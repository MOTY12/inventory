import { readStatus } from "./manifest.mjs";
import { resolve } from "node:path";

try {
  const environmentId = process.env.BACKUP_ENVIRONMENT_ID?.trim();
  const workDir = process.env.BACKUP_WORK_DIR?.trim();
  if (
    !environmentId ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(environmentId) ||
    !workDir
  ) {
    throw new Error("BACKUP_ENVIRONMENT_ID and BACKUP_WORK_DIR are required");
  }
  const status = await readStatus(resolve(workDir), environmentId);
  console.log(
    JSON.stringify(
      status || {
        status: "NO_BACKUP_ATTEMPTS",
        environmentId,
      },
    ),
  );
} catch {
  console.error(
    JSON.stringify({
      status: "FAILED",
      failureCode: "BACKUP_STATUS_UNAVAILABLE",
    }),
  );
  process.exitCode = 1;
}
