import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { loadBackupConfig } from "./config.mjs";
import {
  decryptFile,
  encryptFile,
  LocalKeyProvider,
  readEnvelopeHeader,
  sha256File,
} from "./encryption.mjs";
import {
  createBackupId,
  signManifest,
  validateManifest,
  verifyManifest,
} from "./manifest.mjs";
import { evaluateRetention } from "./retention.mjs";
import { BackupStorage } from "./storage.mjs";
import {
  BACKUP_SNAPSHOT_TABLES,
  collectDatabaseSnapshot,
  compareDatabaseSnapshots,
} from "./database-snapshot.mjs";

const localEnvironment = (overrides = {}) => ({
  NODE_ENV: "development",
  BACKUP_ENVIRONMENT_ID: "test-env",
  BACKUP_WORK_DIR: join(tmpdir(), "backup-work-test"),
  BACKUP_STORAGE_PROVIDER: "local",
  BACKUP_LOCAL_DIR: join(tmpdir(), "backup-artifacts-test"),
  BACKUP_ENCRYPTION_PROVIDER: "local-key",
  BACKUP_ENCRYPTION_KEY_BASE64: randomBytes(32).toString("base64"),
  ...overrides,
});

test("backup configuration accepts local dev but rejects unsafe production defaults", () => {
  const config = loadBackupConfig(localEnvironment());
  assert.equal(config.storageProvider, "local");
  assert.equal(config.encryptionProvider, "local-key");
  assert.equal(config.retentionDays, undefined);
  assert.throws(
    () =>
      loadBackupConfig(localEnvironment({ BACKUP_ENVIRONMENT_ID: "../prod" })),
    /Invalid BACKUP_ENVIRONMENT_ID/,
  );
  assert.throws(
    () =>
      loadBackupConfig(
        localEnvironment({ BACKUP_ENCRYPTION_KEY_BASE64: "not-a-key" }),
      ),
    /32-byte base64 key/,
  );
  assert.throws(
    () => loadBackupConfig(localEnvironment({ NODE_ENV: "production" })),
    /Production backups require S3 storage and AWS KMS/,
  );
  const productionConfig = loadBackupConfig(
    localEnvironment({
      NODE_ENV: "production",
      BACKUP_STORAGE_PROVIDER: "s3",
      BACKUP_S3_BUCKET: "recovery-bucket",
      BACKUP_AWS_REGION: "eu-west-1",
      BACKUP_S3_EXPECTED_BUCKET_OWNER: "123456789012",
      BACKUP_ENCRYPTION_PROVIDER: "aws-kms",
      BACKUP_KMS_KEY_ID: "alias/backup",
      BACKUP_RETENTION_DAYS: "30",
      BACKUP_RPO_HOURS: "24",
      BACKUP_RTO_MINUTES: "240",
    }),
  );
  assert.equal(productionConfig.production, true);
  assert.throws(
    () =>
      loadBackupConfig(
        localEnvironment({
          NODE_ENV: "production",
          BACKUP_STORAGE_PROVIDER: "s3",
          BACKUP_S3_BUCKET: "recovery-bucket",
          BACKUP_AWS_REGION: "eu-west-1",
          BACKUP_S3_EXPECTED_BUCKET_OWNER: "123456789012",
          BACKUP_ENCRYPTION_PROVIDER: "aws-kms",
          BACKUP_KMS_KEY_ID: "alias/backup",
        }),
      ),
    /owner-approved BACKUP_RETENTION_DAYS/,
  );
});

test("streaming AES-GCM envelope round-trips and uses a unique data key per backup", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "stockroom-backup-crypto-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const provider = new LocalKeyProvider(randomBytes(32).toString("base64"));
  const source = join(directory, "source.dump");
  const encryptedOne = join(directory, "one.enc");
  const encryptedTwo = join(directory, "two.enc");
  const restored = join(directory, "restored.dump");
  const input = randomBytes(9 * 1024 * 1024 + 17);
  await writeFile(source, input, { mode: 0o600 });
  const backupOne = createBackupId();
  const backupTwo = createBackupId();
  const one = await encryptFile(source, encryptedOne, {
    provider,
    backupId: backupOne,
  });
  const two = await encryptFile(source, encryptedTwo, {
    provider,
    backupId: backupTwo,
  });
  assert.notEqual(
    one.header.wrappedDataKey.ciphertext,
    two.header.wrappedDataKey.ciphertext,
  );
  assert.notEqual(
    await sha256File(encryptedOne),
    await sha256File(encryptedTwo),
  );
  await decryptFile(encryptedOne, restored, { provider });
  assert.deepEqual(await readFile(restored), input);
  assert.equal((await stat(encryptedOne)).mode & 0o777, 0o600);
});

test("authenticated decryption rejects ciphertext or wrong-key tampering and removes plaintext output", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "stockroom-backup-tamper-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const provider = new LocalKeyProvider(randomBytes(32).toString("base64"));
  const source = join(directory, "source.dump");
  const encrypted = join(directory, "source.enc");
  const tampered = join(directory, "tampered.enc");
  const output = join(directory, "plaintext.dump");
  await writeFile(source, "synthetic archive bytes", { mode: 0o600 });
  const { header } = await encryptFile(source, encrypted, {
    provider,
    backupId: createBackupId(),
  });
  const bytes = await readFile(encrypted);
  bytes[bytes.length - 20] ^= 1;
  await writeFile(tampered, bytes, { mode: 0o600 });
  await assert.rejects(decryptFile(tampered, output, { provider }));
  await assert.rejects(stat(output), { code: "ENOENT" });
  await assert.rejects(
    decryptFile(encrypted, output, {
      provider: new LocalKeyProvider(randomBytes(32).toString("base64")),
    }),
  );
  assert.equal(header.algorithm, "AES-256-GCM");
  bytes[0] ^= 1;
  await writeFile(tampered, bytes, { mode: 0o600 });
  await assert.rejects(
    readEnvelopeHeader(tampered),
    /Invalid encrypted backup format/,
  );
});

test("versioned manifests authenticate metadata and reject tampering", () => {
  const key = randomBytes(32);
  const manifest = signManifest(
    {
      manifestVersion: 1,
      backupId: createBackupId(),
      status: "VERIFIED",
      verificationStatus: "VERIFIED",
      archiveSha256: "a".repeat(64),
      encryptedSha256: "b".repeat(64),
      encryptedDataKey: { ciphertext: "opaque", provider: "local-key" },
      remoteObject: { key: "recovery/test/artifact.enc" },
      completedAt: new Date().toISOString(),
    },
    key,
  );
  assert.equal(verifyManifest(manifest, key), true);
  assert.equal(validateManifest(manifest).manifestVersion, 1);
  assert.throws(
    () => verifyManifest({ ...manifest, sourceEnvironment: "attacker" }, key),
    /authentication failed/,
  );
  assert.throws(
    () => verifyManifest(manifest, randomBytes(32)),
    /authentication failed/,
  );
});

test("retention is a dry-run, protects incomplete and held backups, and defaults to no expiry", () => {
  const now = new Date("2026-11-29T00:00:00.000Z");
  const expired = {
    backupId: randomUUID(),
    status: "VERIFIED",
    verificationStatus: "VERIFIED",
    completedAt: "2026-10-01T00:00:00.000Z",
  };
  const held = { ...expired, backupId: randomUUID() };
  const incomplete = { ...expired, backupId: randomUUID(), status: "FAILED" };
  const result = evaluateRetention([expired, held, incomplete], {
    now,
    retentionDays: 30,
    legalHoldIds: [held.backupId],
  });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].backupId, expired.backupId);
  assert.deepEqual(
    new Set(result.protected),
    new Set([held.backupId, incomplete.backupId]),
  );
  assert.equal(evaluateRetention([expired], { now }).mode, "disabled");
  assert.deepEqual(evaluateRetention([expired], { now }).candidates, []);
});

test("local storage preserves unique objects, verifies checksum, and rejects traversal", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "stockroom-backup-storage-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = loadBackupConfig(
    localEnvironment({
      BACKUP_LOCAL_DIR: join(directory, "objects"),
      BACKUP_WORK_DIR: join(directory, "work"),
    }),
  );
  const storage = new BackupStorage(config);
  const source = join(directory, "artifact.enc");
  const contents = Buffer.from("encrypted synthetic archive");
  await writeFile(source, contents, { mode: 0o600 });
  const backupId = createBackupId();
  const key = storage.objectKey(backupId, "database.dump.enc");
  const sha256 = await sha256File(source);
  const uploaded = await storage.putFile(key, source, { backupId, sha256 });
  assert.equal(uploaded.size, contents.length);
  await storage.verifyFile(key, { backupId, size: contents.length, sha256 });
  await assert.rejects(storage.putFile(key, source, { backupId, sha256 }), {
    code: "EEXIST",
  });
  assert.throws(() => storage.localPath("../../outside"), /escaped/);
});

test("S3 multipart upload retries parts, verifies remote bytes, and aborts failed uploads", async (t) => {
  const directory = await mkdtemp(
    join(tmpdir(), "stockroom-backup-multipart-"),
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = {
    production: false,
    storageProvider: "s3",
    environmentId: "test-env",
    prefix: "stockroom",
    bucket: "test-bucket",
    awsRegion: "us-east-1",
    retries: 1,
    partSizeBytes: 5 * 1024 * 1024,
    uploadTimeoutMs: 10_000,
  };
  let remote;
  let uploadAttempts = 0;
  let shouldFail = false;
  let aborted = false;
  let uploadedParts = [];
  const mockClient = {
    async send(command) {
      const input = command.input;
      switch (command.constructor.name) {
        case "HeadObjectCommand":
          if (!remote)
            throw Object.assign(new Error("missing"), {
              name: "NotFound",
              $metadata: { httpStatusCode: 404 },
            });
          return {
            ContentLength: remote.body.length,
            Metadata: remote.metadata,
          };
        case "CreateMultipartUploadCommand":
          uploadedParts = [];
          return { UploadId: "test-upload" };
        case "UploadPartCommand":
          uploadAttempts += 1;
          if (shouldFail) throw new Error("synthetic upload fault");
          if (uploadAttempts === 1) throw new Error("transient upload fault");
          uploadedParts.push(Buffer.from(input.Body));
          return { ETag: `part-${input.PartNumber}` };
        case "CompleteMultipartUploadCommand":
          remote = {
            body: Buffer.concat(uploadedParts),
            metadata: { "backup-id": input.Key.split("/")[2], sha256: "" },
          };
          return {};
        case "AbortMultipartUploadCommand":
          aborted = true;
          return {};
        case "GetObjectCommand":
          return { Body: Readable.from([remote.body]) };
        default:
          throw new Error(`Unexpected S3 command: ${command.constructor.name}`);
      }
    },
    destroy() {},
  };
  const storage = new BackupStorage(config, mockClient);
  const source = join(directory, "large.enc");
  const payload = randomBytes(10 * 1024 * 1024 + 7);
  await writeFile(source, payload, { mode: 0o600 });
  const sha256 = await sha256File(source);
  const backupId = createBackupId();
  const key = storage.objectKey(backupId, "database.dump.enc");
  await storage.putFile(key, source, { backupId, sha256 });
  remote.metadata.sha256 = sha256;
  assert.equal(uploadAttempts, 4);
  assert.deepEqual(remote.body, payload);
  await storage.verifyFile(key, { backupId, size: payload.length, sha256 });

  remote = undefined;
  shouldFail = true;
  await assert.rejects(
    storage.putFile(
      storage.objectKey(createBackupId(), "database.dump.enc"),
      source,
      { backupId, sha256 },
    ),
  );
  assert.equal(aborted, true);
});

test("database snapshot reconciliation compares row counts and exact decimal totals without record data", async () => {
  const queryable = {
    async query(sql) {
      if (sql.includes("COUNT(*)::text AS count FROM public.")) {
        const table = sql.match(/public\."([^\"]+)"/)?.[1];
        return { rows: [{ count: table === "invoices" ? "2" : "1" }] };
      }
      if (sql.includes("FROM public.inventory_balances")) {
        return {
          rows: [
            {
              currency: "NGN",
              balances: "1",
              on_hand: "80.000000",
              reserved: "0.000000",
              in_transit: "0.000000",
              inventory_value: "400000.0000000000",
            },
          ],
        };
      }
      if (sql.includes("FROM public.invoices")) {
        return {
          rows: [
            {
              currency: "NGN",
              status: "ISSUED",
              count: "2",
              total_amount: "160000.0000",
            },
          ],
        };
      }
      if (sql.includes("FROM public.customer_payments")) {
        return {
          rows: [
            {
              currency: "NGN",
              count: "2",
              recorded_amount: "160000.0000",
              effective_amount: "160000.0000",
            },
          ],
        };
      }
      if (sql.includes("FROM public.stock_movements")) {
        return {
          rows: [
            {
              movement_type: "FULFILLMENT",
              count: "1",
              quantity_delta: "-20.000000",
              absolute_quantity: "20.000000",
            },
          ],
        };
      }
      throw new Error("Unexpected query in synthetic database snapshot test");
    },
  };
  const expected = await collectDatabaseSnapshot(queryable);
  assert.equal(
    Object.keys(expected.tableCounts).length,
    BACKUP_SNAPSHOT_TABLES.length,
  );
  assert.equal(expected.inventory[0].inventory_value, "400000.0000000000");
  assert.equal(expected.invoices[0].total_amount, "160000.0000");
  assert.deepEqual(
    compareDatabaseSnapshots(expected, structuredClone(expected)),
    { matches: true, differences: [] },
  );
  const changed = structuredClone(expected);
  changed.payments[0].effective_amount = "159999.9900";
  const difference = compareDatabaseSnapshots(expected, changed);
  assert.equal(difference.matches, false);
  assert.deepEqual(difference.differences, ["payments"]);
  assert.equal(
    JSON.stringify(expected).includes("customer@example.com"),
    false,
  );
});
