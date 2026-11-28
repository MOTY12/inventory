import assert from "node:assert/strict";
import { test } from "node:test";
import { assertOperationalFixture } from "./operational-fixtures.mjs";

test("operational browser fixture requires scoped distinct warehouses and masters", () => {
  const fixture = {
    sourceWarehouseId: "source",
    destinationWarehouseId: "destination",
    productId: "product",
    unitId: "unit",
    supplierId: "supplier",
    customerId: "customer",
  };
  assert.deepEqual(
    assertOperationalFixture({
      scenarioName: "operational-browser",
      stage: "ready-for-browser",
      scenarioResult: { fixture },
    }),
    fixture,
  );
  assert.throws(
    () =>
      assertOperationalFixture({
        scenarioName: "baseline",
        stage: "seeded",
        scenarioResult: { fixture },
      }),
    /operational-browser/,
  );
  assert.throws(
    () =>
      assertOperationalFixture({
        scenarioName: "operational-browser",
        stage: "ready-for-browser",
        scenarioResult: {
          fixture: { ...fixture, destinationWarehouseId: "source" },
        },
      }),
    /strictly unequal/,
  );
});
