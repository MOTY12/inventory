import assert from "node:assert/strict";
import {
  acquireRunLock,
  loadManifest,
  saveManifest,
} from "../../../scripts/qa/manifest.mjs";

export function assertOperationalFixture(manifest) {
  assert.equal(manifest.scenarioName, "operational-browser");
  assert.equal(manifest.stage, "ready-for-browser");
  const fixture = manifest.scenarioResult?.fixture;
  assert.ok(fixture?.sourceWarehouseId && fixture?.destinationWarehouseId);
  assert.notEqual(fixture.sourceWarehouseId, fixture.destinationWarehouseId);
  for (const key of ["productId", "unitId", "supplierId", "customerId"])
    assert.ok(fixture[key], `Fixture is missing ${key}`);
  return fixture;
}

export async function recordOperationalStage(
  runPath,
  runId,
  stage,
  documents = {},
) {
  const unlock = await acquireRunLock(runId);
  try {
    const manifest = await loadManifest(runPath);
    assert.equal(manifest.scenarioName, "operational-browser");
    manifest.scenarioResult ??= { completedStages: [] };
    manifest.scenarioResult.completedStages ??= [];
    for (const [collection, record] of Object.entries(documents)) {
      assert.ok(Array.isArray(manifest.resources[collection]));
      if (!manifest.resources[collection].some((item) => item.id === record.id))
        manifest.resources[collection].push(record);
    }
    if (!manifest.scenarioResult.completedStages.includes(stage))
      manifest.scenarioResult.completedStages.push(stage);
    manifest.stage = `browser:${stage}`;
    await saveManifest(manifest, runPath);
  } finally {
    await unlock();
  }
}
