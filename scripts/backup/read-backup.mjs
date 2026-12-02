import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { createKeyProvider, decryptFile, sha256File } from "./encryption.mjs";
import { verifyManifest } from "./manifest.mjs";
import { BackupStorage } from "./storage.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(new URL(import.meta.url).pathname, "../../..");

export async function fetchVerifiedArchive(config, backupId) {
  if (!/^[0-9a-f-]{36}$/i.test(backupId)) throw new Error("Invalid backup ID");
  const storage = new BackupStorage(config);
  const prefix = `${config.prefix}/${config.environmentId}/${backupId}`;
  const manifest = await storage.getJson(`${prefix}/manifest.json`);
  if (
    manifest.backupId !== backupId ||
    manifest.sourceEnvironment !== config.environmentId
  ) {
    throw new Error(
      "Backup manifest identity does not match the requested environment and backup",
    );
  }
  const keyProvider = createKeyProvider(config);
  const manifestKey = await keyProvider.decryptDataKey(
    manifest.encryptedDataKey,
  );
  try {
    verifyManifest(manifest, manifestKey);
  } finally {
    manifestKey.fill(0);
  }

  const directory = await mkdtemp(join(tmpdir(), "stockroom-restore-"));
  const encryptedPath = join(directory, "database.dump.enc");
  const archivePath = join(directory, "database.dump");
  try {
    await storage.getFile(manifest.remoteObject.key, encryptedPath);
    const artifact = await stat(encryptedPath);
    if (
      artifact.size !== manifest.encryptedArtifactSize ||
      (await sha256File(encryptedPath)) !== manifest.encryptedSha256
    ) {
      throw new Error("Encrypted backup integrity check failed");
    }
    const header = await decryptFile(encryptedPath, archivePath, {
      provider: keyProvider,
    });
    const headerKey = createHash("sha256")
      .update(JSON.stringify(header.wrappedDataKey))
      .digest("hex");
    const manifestKeyRef = createHash("sha256")
      .update(JSON.stringify(manifest.encryptedDataKey))
      .digest("hex");
    if (header.backupId !== backupId || headerKey !== manifestKeyRef)
      throw new Error("Backup encryption header does not match its manifest");
    if (
      (await stat(archivePath)).size !== manifest.archiveSize ||
      (await sha256File(archivePath)) !== manifest.archiveSha256
    ) {
      throw new Error("Decrypted archive integrity check failed");
    }
    await execFileAsync("pg_restore", ["--list", archivePath], {
      cwd: root,
      maxBuffer: 128 * 1024,
      timeout: 60_000,
    });
    return { directory, archivePath, manifest, storage };
  } catch (error) {
    storage.destroy();
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
