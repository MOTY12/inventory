import { createHash } from "node:crypto";
import { join } from "node:path";
import { loadBackupConfig } from "./config.mjs";
import { createKeyProvider, verifyManifestSignature } from "./encryption.mjs";
import {
  readRecoveryCandidate,
  readStatus,
  signManifest,
  verifyManifest,
  writeStatus,
} from "./manifest.mjs";
import { BackupStorage } from "./storage.mjs";

async function readExistingManifest(storage, key) {
  try {
    return await storage.getJson(key);
  } catch (error) {
    if (
      error.code === "ENOENT" ||
      error.name === "NotFound" ||
      error.name === "NoSuchKey" ||
      error.$metadata?.httpStatusCode === 404
    )
      return undefined;
    throw error;
  }
}

async function run() {
  const backupId = process.argv[2];
  if (!backupId || !/^[0-9a-f-]{36}$/i.test(backupId)) {
    throw new Error("Usage: npm run backup:recover -- <backup-id>");
  }
  const config = loadBackupConfig();
  const candidate = await readRecoveryCandidate(config.workDir, backupId);
  if (!candidate || candidate.backupId !== backupId)
    throw new Error("Signed recovery candidate was not found");
  const expectedArtifactKey = `${config.prefix}/${config.environmentId}/${backupId}/database.dump.enc`;
  if (
    candidate.sourceEnvironment !== config.environmentId ||
    candidate.remoteObject?.key !== expectedArtifactKey
  ) {
    throw new Error(
      "Recovery candidate does not match the configured environment",
    );
  }

  const provider = createKeyProvider(config);
  const key = await provider.decryptDataKey(candidate.encryptedDataKey);
  try {
    if (!verifyManifestSignature(candidate, key))
      throw new Error("Recovery candidate authentication failed");
    const storage = new BackupStorage(config);
    try {
      await storage.verifyFile(expectedArtifactKey, {
        backupId,
        size: candidate.encryptedArtifactSize,
        sha256: candidate.encryptedSha256,
      });
      const manifestKey = `${config.prefix}/${config.environmentId}/${backupId}/manifest.json`;
      let manifest = await readExistingManifest(storage, manifestKey);
      if (manifest) {
        verifyManifest(manifest, key);
        if (
          manifest.backupId !== backupId ||
          manifest.encryptedSha256 !== candidate.encryptedSha256 ||
          manifest.archiveSha256 !== candidate.archiveSha256
        ) {
          throw new Error(
            "Existing remote manifest conflicts with the recovery candidate",
          );
        }
      } else {
        manifest = signManifest(
          {
            ...candidate,
            completedAt: new Date().toISOString(),
            status: "VERIFIED",
            verificationStatus: "VERIFIED",
          },
          key,
        );
        try {
          await storage.putJson(manifestKey, manifest, {
            backupId,
            sha256: createHash("sha256")
              .update(JSON.stringify(manifest))
              .digest("hex"),
          });
        } catch {
          const concurrentManifest = await readExistingManifest(
            storage,
            manifestKey,
          );
          if (!concurrentManifest)
            throw new Error("Remote manifest persistence is ambiguous");
          verifyManifest(concurrentManifest, key);
          if (
            concurrentManifest.encryptedSha256 !== candidate.encryptedSha256 ||
            concurrentManifest.archiveSha256 !== candidate.archiveSha256
          ) {
            throw new Error(
              "Concurrent remote manifest conflicts with the recovery candidate",
            );
          }
          manifest = concurrentManifest;
        }
      }
      const persisted = await storage.getJson(manifestKey);
      verifyManifest(persisted, key);
      await writeStatus(config.workDir, config.environmentId, {
        schemaVersion: 1,
        environmentId: config.environmentId,
        backupId,
        status: "VERIFIED",
        stage: "recovered-manifest",
        completedAt: persisted.completedAt,
        lastAttemptAt: (await readStatus(config.workDir, config.environmentId))
          ?.lastAttemptAt,
        lastSuccessAt: persisted.completedAt,
        lastVerifiedAt: new Date().toISOString(),
        archiveSize: persisted.archiveSize,
        encryptedArtifactSize: persisted.encryptedArtifactSize,
        archiveSha256: persisted.archiveSha256,
        encryptedSha256: persisted.encryptedSha256,
        artifactObjectKey: expectedArtifactKey,
        manifestObjectKey: manifestKey,
      });
      await rm(join(config.workDir, "recovery-pending", `${backupId}.json`), {
        force: true,
      });
      console.log(
        JSON.stringify({
          status: "RECOVERED",
          backupId,
          manifestObjectKey: manifestKey,
        }),
      );
    } finally {
      storage.destroy();
    }
  } finally {
    key.fill(0);
    provider.destroy?.();
  }
}

run().catch(() => {
  console.error(
    JSON.stringify({ status: "FAILED", failureCode: "BACKUP_RECOVERY_FAILED" }),
  );
  process.exitCode = 1;
});
