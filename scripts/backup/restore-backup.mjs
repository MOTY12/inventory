import { execFile } from "node:child_process";
import { rm, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { promisify } from "node:util";
import { loadBackupConfig } from "./config.mjs";
import { fetchVerifiedArchive } from "./read-backup.mjs";
import { reconcileRestoredDatabase } from "./reconcile.mjs";

const execFileAsync = promisify(execFile);
const root = resolve(new URL(import.meta.url).pathname, "../../..");

async function run() {
  const recoveryStartedAt = Date.now();
  const backupId = process.argv[2];
  if (!backupId)
    throw new Error("Usage: npm run backup:restore -- <backup-id>");
  if (!process.env.RESTORE_DATABASE_URL)
    throw new Error("Missing RESTORE_DATABASE_URL");
  const config = loadBackupConfig();
  let verified;
  try {
    verified = await fetchVerifiedArchive(config, backupId);
    const manifestPath = `${verified.archivePath}.sha256`;
    await writeFile(
      manifestPath,
      `${verified.manifest.archiveSha256}  ${basename(verified.archivePath)}\n`,
      { mode: 0o600, flag: "wx" },
    );
    await execFileAsync(
      "bash",
      ["scripts/restore-postgres.sh", verified.archivePath, manifestPath],
      {
        cwd: root,
        env: process.env,
        maxBuffer: 128 * 1024,
        timeout: 7_200_000,
      },
    );
    const migration = await execFileAsync(
      "npx",
      ["prisma", "migrate", "status", "--config", "prisma.config.ts"],
      {
        cwd: root,
        env: { ...process.env, DATABASE_URL: process.env.RESTORE_DATABASE_URL },
        maxBuffer: 256 * 1024,
        timeout: 60_000,
      },
    );
    if (
      !/schema is up to date|following migration|database schema is up to date/i.test(
        migration.stdout,
      )
    ) {
      throw new Error(
        "Restored database migration state could not be verified",
      );
    }
    const reconciliation = await reconcileRestoredDatabase(
      process.env.RESTORE_DATABASE_URL,
      verified.manifest.reconciliation,
    );
    if (!reconciliation.matches) {
      throw new Error(
        `Restore reconciliation mismatch: ${reconciliation.differences.join(",")}`,
      );
    }
    console.log(
      JSON.stringify({
        status: "RESTORED_AND_RECONCILED",
        backupId,
        migrationState: "VERIFIED",
        reconciliation: "MATCHED",
        recoveryDurationMs: Date.now() - recoveryStartedAt,
        next: "perform application-level authorization and service smoke checks before any separately approved traffic cutover",
      }),
    );
  } catch {
    console.error(
      JSON.stringify({
        status: "FAILED",
        backupId,
        failureCode: "BACKUP_RESTORE_FAILED",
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
    JSON.stringify({ status: "FAILED", failureCode: "BACKUP_RESTORE_FAILED" }),
  );
  process.exitCode = 1;
});
