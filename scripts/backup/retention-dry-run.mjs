import { loadBackupConfig } from "./config.mjs";
import { createKeyProvider } from "./encryption.mjs";
import { verifyManifest } from "./manifest.mjs";
import { evaluateRetention } from "./retention.mjs";
import { BackupStorage } from "./storage.mjs";

async function run() {
  const config = loadBackupConfig();
  const storage = new BackupStorage(config);
  try {
    const prefix = `${config.prefix}/${config.environmentId}`;
    const keys = await storage.list(prefix);
    const provider = createKeyProvider(config);
    const manifests = [];
    for (const key of keys) {
      const manifest = await storage.getJson(key);
      const dataKey = await provider.decryptDataKey(manifest.encryptedDataKey);
      try {
        verifyManifest(manifest, dataKey);
      } finally {
        dataKey.fill(0);
      }
      manifests.push(manifest);
    }
    const legalHoldIds = (process.env.BACKUP_LEGAL_HOLD_IDS || "")
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    console.log(
      JSON.stringify(
        evaluateRetention(manifests, {
          retentionDays: config.retentionDays,
          legalHoldIds,
        }),
        null,
        2,
      ),
    );
  } finally {
    storage.destroy();
  }
}

run().catch(() => {
  console.error(
    JSON.stringify({
      status: "FAILED",
      failureCode: "RETENTION_DRY_RUN_FAILED",
    }),
  );
  process.exitCode = 1;
});
