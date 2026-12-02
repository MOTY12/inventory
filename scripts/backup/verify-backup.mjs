import { loadBackupConfig } from "./config.mjs";
import { fetchVerifiedArchive } from "./read-backup.mjs";
import { rm } from "node:fs/promises";

async function run() {
  const backupId = process.argv[2];
  if (!backupId) throw new Error("Usage: npm run backup:verify -- <backup-id>");
  const config = loadBackupConfig();
  let verified;
  try {
    verified = await fetchVerifiedArchive(config, backupId);
    console.log(
      JSON.stringify({
        status: "VERIFIED",
        backupId,
        archiveSize: verified.manifest.archiveSize,
        encryptedArtifactSize: verified.manifest.encryptedArtifactSize,
        checks: [
          "manifest-authentication",
          "encrypted-sha256",
          "authenticated-decryption",
          "archive-sha256",
          "pg-restore-list",
        ],
      }),
    );
  } catch {
    console.error(
      JSON.stringify({
        status: "FAILED",
        backupId,
        failureCode: "BACKUP_VERIFICATION_FAILED",
      }),
    );
    process.exitCode = 1;
  } finally {
    verified?.storage.destroy();
    if (verified?.directory)
      await rm(verified.directory, { recursive: true, force: true });
  }
}

run().catch(() => {
  console.error(
    JSON.stringify({
      status: "FAILED",
      failureCode: "BACKUP_VERIFICATION_FAILED",
    }),
  );
  process.exitCode = 1;
});
