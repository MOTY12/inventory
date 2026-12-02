import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pipeline } from "node:stream/promises";

const execFileAsync = promisify(execFile);
const MAGIC = Buffer.from("STKBKP01");
const TAG_BYTES = 16;

export class LocalKeyProvider {
  constructor(base64Key) {
    this.key = Buffer.from(base64Key, "base64");
    if (this.key.length !== 32) throw new Error("Invalid local key length");
    this.provider = "local-key";
    this.keyId = "local-env-key-v1";
  }

  async generateDataKey() {
    const plaintextKey = randomBytes(32);
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    const ciphertext = Buffer.concat([
      cipher.update(plaintextKey),
      cipher.final(),
    ]);
    return {
      plaintextKey,
      wrappedDataKey: {
        provider: this.provider,
        keyId: this.keyId,
        ciphertext: ciphertext.toString("base64"),
        nonce: nonce.toString("base64"),
        tag: cipher.getAuthTag().toString("base64"),
      },
    };
  }

  async decryptDataKey(wrapped) {
    if (wrapped.provider !== this.provider || wrapped.keyId !== this.keyId) {
      throw new Error(
        "Backup encryption key provider or key reference does not match",
      );
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      Buffer.from(wrapped.nonce, "base64"),
    );
    decipher.setAuthTag(Buffer.from(wrapped.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(wrapped.ciphertext, "base64")),
      decipher.final(),
    ]);
  }

  destroy() {
    this.key.fill(0);
  }
}

export class AwsKmsKeyProvider {
  constructor({ keyId, region }) {
    this.keyId = keyId;
    this.region = region;
    this.provider = "aws-kms";
  }

  async generateDataKey() {
    const { stdout } = await execFileAsync(
      "aws",
      [
        "kms",
        "generate-data-key",
        "--key-id",
        this.keyId,
        "--key-spec",
        "AES_256",
        "--region",
        this.region,
        "--output",
        "json",
        "--no-cli-pager",
      ],
      { maxBuffer: 64 * 1024, timeout: 30_000 },
    );
    const result = JSON.parse(stdout);
    const plaintextKey = Buffer.from(result.Plaintext, "base64");
    if (plaintextKey.length !== 32 || !result.CiphertextBlob)
      throw new Error("KMS returned an invalid data key");
    return {
      plaintextKey,
      wrappedDataKey: {
        provider: this.provider,
        keyId: result.KeyId || this.keyId,
        ciphertext: result.CiphertextBlob,
      },
    };
  }

  async decryptDataKey(wrapped) {
    if (wrapped.provider !== this.provider || !wrapped.ciphertext) {
      throw new Error("Backup encryption key provider does not match");
    }
    const directory = await import("node:fs/promises").then(({ mkdtemp }) =>
      mkdtemp(join(tmpdir(), "stockroom-kms-")),
    );
    const blobPath = join(directory, "encrypted-key.bin");
    try {
      await writeFile(blobPath, Buffer.from(wrapped.ciphertext, "base64"), {
        mode: 0o600,
        flag: "wx",
      });
      const { stdout } = await execFileAsync(
        "aws",
        [
          "kms",
          "decrypt",
          "--key-id",
          wrapped.keyId,
          "--ciphertext-blob",
          `fileb://${blobPath}`,
          "--region",
          this.region,
          "--output",
          "json",
          "--no-cli-pager",
        ],
        { maxBuffer: 64 * 1024, timeout: 30_000 },
      );
      const result = JSON.parse(stdout);
      const plaintextKey = Buffer.from(result.Plaintext, "base64");
      if (plaintextKey.length !== 32)
        throw new Error("KMS returned an invalid data key");
      return plaintextKey;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

export function createKeyProvider(config) {
  return config.encryptionProvider === "aws-kms"
    ? new AwsKmsKeyProvider({
        keyId: config.kmsKeyId,
        region: config.awsRegion,
      })
    : new LocalKeyProvider(config.localKeyBase64);
}

export async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function encryptFile(
  sourcePath,
  encryptedPath,
  { provider, backupId, nonce = randomBytes(12) },
) {
  const { plaintextKey, wrappedDataKey } = await provider.generateDataKey();
  const header = Buffer.from(
    JSON.stringify({
      formatVersion: 1,
      algorithm: "AES-256-GCM",
      backupId,
      nonce: nonce.toString("base64"),
      wrappedDataKey,
    }),
  );
  if (header.length > 64 * 1024)
    throw new Error("Backup encryption header is too large");
  await mkdir(dirname(encryptedPath), { recursive: true, mode: 0o700 });
  let created = false;
  try {
    const output = await open(encryptedPath, "wx", 0o600);
    created = true;
    const authenticatedHeader = Buffer.alloc(12 + header.length);
    MAGIC.copy(authenticatedHeader, 0);
    authenticatedHeader.writeUInt32BE(header.length, 8);
    header.copy(authenticatedHeader, 12);
    await output.write(authenticatedHeader);
    await output.close();
    const cipher = createCipheriv("aes-256-gcm", plaintextKey, nonce);
    cipher.setAAD(authenticatedHeader);
    await pipeline(
      createReadStream(sourcePath),
      cipher,
      createWriteStream(encryptedPath, { flags: "a", mode: 0o600 }),
    );
    await writeFile(encryptedPath, cipher.getAuthTag(), {
      flag: "a",
      mode: 0o600,
    });
    return {
      header: JSON.parse(header.toString()),
      manifestKey: Buffer.from(plaintextKey),
    };
  } catch (error) {
    if (created) await rm(encryptedPath, { force: true });
    throw error;
  } finally {
    plaintextKey.fill(0);
  }
}

export async function readEnvelopeHeader(path) {
  const handle = await open(path, "r");
  try {
    const prefix = Buffer.alloc(12);
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    if (bytesRead !== prefix.length || !prefix.subarray(0, 8).equals(MAGIC)) {
      throw new Error("Invalid encrypted backup format");
    }
    const length = prefix.readUInt32BE(8);
    if (length < 2 || length > 64 * 1024)
      throw new Error("Invalid encrypted backup header length");
    const headerBytes = Buffer.alloc(length);
    const result = await handle.read(headerBytes, 0, length, 12);
    if (result.bytesRead !== length)
      throw new Error("Truncated encrypted backup header");
    const header = JSON.parse(headerBytes.toString());
    if (
      header.formatVersion !== 1 ||
      header.algorithm !== "AES-256-GCM" ||
      !header.backupId
    ) {
      throw new Error("Unsupported encrypted backup format");
    }
    return {
      header,
      ciphertextOffset: 12 + length,
      authenticatedHeader: Buffer.concat([prefix, headerBytes]),
    };
  } finally {
    await handle.close();
  }
}

export async function decryptFile(encryptedPath, outputPath, { provider }) {
  const { header, ciphertextOffset, authenticatedHeader } =
    await readEnvelopeHeader(encryptedPath);
  const fileStat = await stat(encryptedPath);
  const ciphertextLength = fileStat.size - ciphertextOffset - TAG_BYTES;
  if (ciphertextLength <= 0) throw new Error("Encrypted backup is truncated");
  const handle = await open(encryptedPath, "r");
  const tag = Buffer.alloc(TAG_BYTES);
  try {
    await handle.read(tag, 0, TAG_BYTES, fileStat.size - TAG_BYTES);
  } finally {
    await handle.close();
  }
  const plaintextKey = await provider.decryptDataKey(header.wrappedDataKey);
  let created = false;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      plaintextKey,
      Buffer.from(header.nonce, "base64"),
    );
    decipher.setAAD(authenticatedHeader);
    decipher.setAuthTag(tag);
    await pipeline(
      createReadStream(encryptedPath, {
        start: ciphertextOffset,
        end: ciphertextOffset + ciphertextLength - 1,
      }),
      decipher,
      createWriteStream(outputPath, { flags: "wx", mode: 0o600 }),
    );
    created = true;
    return header;
  } catch (error) {
    await rm(outputPath, { force: true });
    throw error;
  } finally {
    plaintextKey.fill(0);
    if (!created) await rm(outputPath, { force: true });
  }
}

export function manifestSignature(manifest, key) {
  const signingKey = Buffer.from(
    hkdfSync(
      "sha256",
      key,
      Buffer.from(manifest.backupId),
      Buffer.from("stockroom-backup-manifest-v1"),
      32,
    ),
  );
  const unsigned = { ...manifest };
  delete unsigned.signature;
  const canonical = JSON.stringify(sortObject(unsigned));
  const digest = createHmac("sha256", signingKey)
    .update(canonical)
    .digest("hex");
  signingKey.fill(0);
  return digest;
}

export function verifyManifestSignature(manifest, key) {
  const expected = Buffer.from(manifestSignature(manifest, key), "hex");
  const supplied = Buffer.from(manifest.signature || "", "hex");
  return (
    supplied.length === expected.length && timingSafeEqual(supplied, expected)
  );
}

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortObject(value[key])]),
    );
  }
  return value;
}
