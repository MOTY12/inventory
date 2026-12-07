import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { loadBackupConfig } from "./config.mjs";
import { acquireBackupLock } from "./database-lock.mjs";
import { collectDatabaseSnapshot } from "./database-snapshot.mjs";
import { createKeyProvider, encryptFile, sha256File } from "./encryption.mjs";
import {
  backupObjectKeys,
  createBackupId,
  readStatus,
  signManifest,
  writeRecoveryCandidate,
  writeStatus,
} from "./manifest.mjs";
import { BackupStorage } from "./storage.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(dirname(new URL(import.meta.url).pathname), "../..");

async function run() {
  const config = loadBackupConfig();
  await mkdir(config.workDir, { recursive: true, mode: 0o700 });
  const startedAt = new Date();
  const backupId = createBackupId();
  const previous = await readStatus(config.workDir, config.environmentId);
  let stage = "lock";
  let lock;
  let storage;
  let operationDir;
  let keyProvider;
  let manifestKey;
  let artifactObjectKey;
  let recoveryCandidatePath;
  const baseStatus = {
    schemaVersion: 1,
    environmentId: config.environmentId,
    backupId,
    lastAttemptAt: startedAt.toISOString(),
    lastSuccessAt: previous?.lastSuccessAt,
    lastVerifiedAt: previous?.lastVerifiedAt,
    status: "RUNNING",
  };
  try {
    lock = await acquireBackupLock(process.env.DATABASE_URL);
    storage = new BackupStorage(config);
    await writeStatus(config.workDir, config.environmentId, {
      ...baseStatus,
      stage,
    });
    operationDir = await mkdtemp(
      join(config.workDir, `operation-${backupId}-`),
    );
    await mkdir(operationDir, { mode: 0o700 });

    stage = "database-snapshot";
    const reconciliation = await lock.snapshot(collectDatabaseSnapshot);

    stage = "database-archive";
    const archiveDir = join(operationDir, "archive");
    await execFileAsync("bash", ["scripts/backup-postgres.sh", archiveDir], {
      cwd: root,
      env: { ...process.env, PG_DUMP_SNAPSHOT: lock.snapshotId },
      maxBuffer: 256 * 1024,
      timeout: 7_200_000,
    });
    const archiveName = (await readdir(archiveDir)).find((name) =>
      name.endsWith(".dump"),
    );
    if (!archiveName)
      throw new Error("Database archive stage produced no archive");
    const archivePath = join(archiveDir, archiveName);
    const archiveSize = (await stat(archivePath)).size;
    const archiveSha256 = await sha256File(archivePath);

    stage = "migration-state";
    const migration = await execFileAsync(
      "npx",
      ["prisma", "migrate", "status", "--config", "prisma.config.ts"],
      {
        cwd: root,
        env: process.env,
        maxBuffer: 256 * 1024,
        timeout: 60_000,
      },
    );
    const migrationSummary = migration.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(-3)
      .join("; ")
      .slice(0, 400);
    if (
      !/schema is up to date|following migration|database schema is up to date/i.test(
        migration.stdout,
      )
    ) {
      throw new Error("Migration state could not be confirmed as up to date");
    }

    stage = "encryption";
    const encryptedPath = join(operationDir, "database.dump.enc");
    keyProvider = createKeyProvider(config);
    const encrypted = await encryptFile(archivePath, encryptedPath, {
      provider: keyProvider,
      backupId,
    });
    manifestKey = encrypted.manifestKey;
    const encryptedSha256 = await sha256File(encryptedPath);
    const encryptedSize = (await stat(encryptedPath)).size;
    const encryption = {
      algorithm: "AES-256-GCM",
      formatVersion: 1,
      provider: encrypted.header.wrappedDataKey.provider,
      keyReference: encrypted.header.wrappedDataKey.keyId,
    };

    const objectKeys = backupObjectKeys(
      {
        objectKey: (id, name) =>
          `${config.prefix}/${config.environmentId}/${id}/${name}`,
      },
      backupId,
    );
    artifactObjectKey = objectKeys.artifact;
    const packageData = JSON.parse(
      await readFile(join(root, "package.json"), "utf8"),
    );
    let gitCommit = null;
    try {
      gitCommit = (
        await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root })
      ).stdout.trim();
    } catch {
      /* Working trees without Git still carry a valid backup. */
    }
    const candidate = signManifest(
      {
        manifestVersion: 1,
        backupId,
        sourceEnvironment: config.environmentId,
        databaseFingerprint: lock.identity.fingerprint,
        postgresMajorVersion: lock.identity.postgresMajor,
        applicationVersion: packageData.version,
        gitCommit,
        startedAt: startedAt.toISOString(),
        migrationState: { verified: true, summary: migrationSummary },
        reconciliation,
        archiveSize,
        encryptedArtifactSize: encryptedSize,
        archiveSha256,
        encryptedSha256,
        encryption: {
          ...encryption,
          encryptedDataKey: encrypted.header.wrappedDataKey,
        },
        encryptedDataKey: encrypted.header.wrappedDataKey,
        remoteObject: {
          provider: config.storageProvider,
          bucket: config.bucket || null,
          key: objectKeys.artifact,
        },
        status: "PENDING",
        verificationStatus: "PENDING",
      },
      manifestKey,
    );
    recoveryCandidatePath = await writeRecoveryCandidate(
      config.workDir,
      backupId,
      candidate,
    );

    stage = "artifact-upload";
    const uploaded = await storage.putFile(objectKeys.artifact, encryptedPath, {
      backupId,
      sha256: encryptedSha256,
    });
    stage = "artifact-verification";
    await storage.verifyFile(objectKeys.artifact, {
      backupId,
      size: uploaded.size,
      sha256: encryptedSha256,
    });

    stage = "manifest-persistence";
    const completedAt = new Date();
    const unsignedManifest = {
      ...candidate,
      completedAt: completedAt.toISOString(),
      status: "VERIFIED",
      verificationStatus: "VERIFIED",
    };
    const manifest = signManifest(unsignedManifest, manifestKey);
    await writeRecoveryCandidate(config.workDir, backupId, manifest);
    await storage.putJson(objectKeys.manifest, manifest, {
      backupId,
      sha256: createHash("sha256")
        .update(JSON.stringify(manifest))
        .digest("hex"),
    });
    const persisted = await storage.getJson(objectKeys.manifest);
    const verifyKey = await keyProvider.decryptDataKey(
      persisted.encryptedDataKey,
    );
    try {
      const { verifyManifest } = await import("./manifest.mjs");
      verifyManifest(persisted, verifyKey);
    } finally {
      verifyKey.fill(0);
    }
    await rm(recoveryCandidatePath, { force: true });

    const durationMs = Date.now() - startedAt.getTime();
    const result = {
      ...baseStatus,
      status: "VERIFIED",
      stage: "complete",
      completedAt: completedAt.toISOString(),
      durationMs,
      archiveSize,
      encryptedArtifactSize: encryptedSize,
      archiveSha256,
      encryptedSha256,
      artifactObjectKey: objectKeys.artifact,
      manifestObjectKey: objectKeys.manifest,
      lastSuccessAt: completedAt.toISOString(),
      lastVerifiedAt: completedAt.toISOString(),
    };
    await writeStatus(config.workDir, config.environmentId, result);
    console.log(JSON.stringify(result));
  } catch (error) {
    const failureCode =
      error.code === "BACKUP_ALREADY_RUNNING"
        ? error.code
        : `BACKUP_${stage.toUpperCase().replaceAll("-", "_")}_FAILED`;
    const status = {
      ...baseStatus,
      status: "FAILED",
      stage,
      failureCode,
      durationMs: Date.now() - startedAt.getTime(),
      ...(artifactObjectKey ? { artifactObjectKey } : {}),
      recoveryAvailable: Boolean(recoveryCandidatePath),
    };
    try {
      await writeStatus(config.workDir, config.environmentId, status);
    } catch {
      /* Do not print filesystem or credential-bearing errors. */
    }
    console.error(JSON.stringify(status));
    process.exitCode = 1;
  } finally {
    if (operationDir) await rm(operationDir, { recursive: true, force: true });
    storage?.destroy();
    manifestKey?.fill(0);
    keyProvider?.destroy?.();
    if (lock) await lock.release();
  }
}

run().catch(() => {
  console.error(
    JSON.stringify({
      status: "FAILED",
      failureCode: "BACKUP_CONFIGURATION_OR_INITIALIZATION_FAILED",
    }),
  );
  process.exitCode = 1;
});
