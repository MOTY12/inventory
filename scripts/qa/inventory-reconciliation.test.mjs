import assert from "node:assert/strict";
import { test } from "node:test";
import { reconcileInventoryLifecycle } from "./inventory-reconciliation.mjs";

const fixture = {
  purchased: "100",
  transferOut: "30",
  transferIn: "30",
  fulfilled: "20",
  sourceOnHand: "70",
  destinationOnHand: "10",
  weightedAverageCost: "5000",
  costOfGoodsSold: "100000",
  inventoryValue: "400000",
};

test("operational lifecycle reconciliation accepts exact persisted balances", () => {
  const result = reconcileInventoryLifecycle(fixture);
  assert.equal(result.passed, true);
  assert.deepEqual(result.actual, {
    totalOnHand: "80",
    expectedTotalOnHand: "80",
    expectedInventoryValue: "400000",
    expectedCostOfGoodsSold: "100000",
  });
});

test("reconciliation catches transfer and balance mismatches", () => {
  const result = reconcileInventoryLifecycle({
    ...fixture,
    destinationOnHand: "9.999999",
  });
  assert.equal(result.passed, false);
  assert.equal(result.checks.destinationBalance, false);
  assert.equal(result.checks.totalBalance, false);
});

test("reconciliation rejects binary-float or over-precision inputs", () => {
  assert.throws(
    () => reconcileInventoryLifecycle({ ...fixture, inventoryValue: 400000 }),
    /exact decimal string/,
  );
  assert.throws(
    () =>
      reconcileInventoryLifecycle({ ...fixture, sourceOnHand: "70.0000001" }),
    /exceeds 6 decimal places/,
  );
});
