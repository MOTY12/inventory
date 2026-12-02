export function evaluateRetention(
  manifests,
  { now = new Date(), retentionDays, legalHoldIds = [] } = {},
) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    return {
      mode: "disabled",
      candidates: [],
      protected: manifests.map((manifest) => manifest.backupId),
    };
  }
  const cutoff = now.getTime() - retentionDays * 86_400_000;
  const legalHolds = new Set(legalHoldIds);
  const candidates = [];
  const protectedIds = [];
  for (const manifest of manifests) {
    const completed = Date.parse(manifest.completedAt);
    if (
      manifest.status !== "VERIFIED" ||
      manifest.verificationStatus !== "VERIFIED" ||
      legalHolds.has(manifest.backupId) ||
      !Number.isFinite(completed) ||
      completed >= cutoff
    ) {
      protectedIds.push(manifest.backupId);
    } else {
      candidates.push({
        backupId: manifest.backupId,
        completedAt: manifest.completedAt,
        action: "WOULD_EXPIRE",
      });
    }
  }
  return {
    mode: "dry-run",
    cutoff: new Date(cutoff).toISOString(),
    candidates,
    protected: protectedIds,
  };
}
