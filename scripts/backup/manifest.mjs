import { randomUUID } from "node:crypto";
import { readFile, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { manifestSignature, verifyManifestSignature } from "./encryption.mjs";

export function createBackupId() {
  return randomUUID();
}

export function signManifest(manifest, key) {
  const signed = { ...manifest };
  signed.signature = manifestSignature(signed, key);
  return signed;
}

export function validateManifest(value) {
  if (
    !value ||
    value.manifestVersion !== 1 ||
    !/^[0-9a-f-]{36}$/i.test(value.backupId || "")
  ) {
    throw new Error("Unsupported or invalid backup manifest");
  }
  if (value.status !== "VERIFIED" || value.verificationStatus !== "VERIFIED") {
    throw new Error("Backup manifest is not verified");
  }
  for (const name of ["archiveSha256", "encryptedSha256"]) {
    if (!/^[0-9a-f]{64}$/.test(value[name] || ""))
      throw new Error(`Invalid manifest ${name}`);
  }
  if (
    typeof value.encryptedDataKey?.ciphertext !== "string" ||
    !value.remoteObject?.key
  ) {
    throw new Error("Backup manifest is missing key or object metadata");
  }
  return value;
}

export function verifyManifest(manifest, key) {
  validateManifest(manifest);
  if (!verifyManifestSignature(manifest, key))
    throw new Error("Backup manifest authentication failed");
  return true;
}

export async function readManifest(path) {
  return validateManifest(JSON.parse(await readFile(path, "utf8")));
}

export async function writeStatus(workDir, environmentId, status) {
  const directory = join(workDir, "status");
  await (
    await import("node:fs/promises")
  ).mkdir(directory, { recursive: true, mode: 0o700 });
  const destination = join(directory, `${environmentId}.json`);
  const temporary = join(directory, `.${environmentId}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(status, null, 2)}\n`);
  } finally {
    await handle.close();
  }
  try {
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return destination;
}

export async function readStatus(workDir, environmentId) {
  try {
    return JSON.parse(
      await readFile(join(workDir, "status", `${environmentId}.json`), "utf8"),
    );
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function writeRecoveryCandidate(workDir, backupId, candidate) {
  const directory = join(workDir, "recovery-pending");
  await (
    await import("node:fs/promises")
  ).mkdir(directory, {
    recursive: true,
    mode: 0o700,
  });
  const destination = join(directory, `${backupId}.json`);
  const temporary = join(directory, `.${backupId}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(candidate, null, 2)}\n`);
  } finally {
    await handle.close();
  }
  try {
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  return destination;
}

export async function readRecoveryCandidate(workDir, backupId) {
  try {
    return JSON.parse(
      await readFile(
        join(workDir, "recovery-pending", `${backupId}.json`),
        "utf8",
      ),
    );
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

export function backupObjectKeys(storage, backupId) {
  return {
    artifact: storage.objectKey(backupId, "database.dump.enc"),
    manifest: storage.objectKey(backupId, "manifest.json"),
  };
}
