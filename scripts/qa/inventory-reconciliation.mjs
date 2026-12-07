import assert from "node:assert/strict";

function decimal(value, places, label) {
  assert.equal(
    typeof value,
    "string",
    `${label} must be an exact decimal string`,
  );
  const text = String(value ?? "");
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  assert.ok(match, `${label} must be an exact decimal string`);
  const fraction = match[3] || "";
  assert.ok(
    fraction.length <= places,
    `${label} exceeds ${places} decimal places`,
  );
  const factor = 10n ** BigInt(places);
  const result =
    BigInt(match[2]) * factor + BigInt(fraction.padEnd(places, "0") || "0");
  return match[1] === "-" ? -result : result;
}

/** Reconcile run-scoped persisted quantities and values without JS floating point. */
export function reconcileInventoryLifecycle(actual) {
  const qty = (key) => decimal(actual[key], 6, key);
  const money = (key) => decimal(actual[key], 4, key);
  const purchased = qty("purchased");
  const transferOut = qty("transferOut");
  const transferIn = qty("transferIn");
  const fulfilled = qty("fulfilled");
  const source = qty("sourceOnHand");
  const destination = qty("destinationOnHand");
  const unitCost = money("weightedAverageCost");
  const cogs = money("costOfGoodsSold");
  const inventoryValue = money("inventoryValue");
  const total = source + destination;
  const expectedTotal = purchased - fulfilled;
  const expectedValue = (total * unitCost) / 1_000_000n;
  const expectedCogs = (fulfilled * unitCost) / 1_000_000n;
  const checks = {
    sourceBalance: source === purchased - transferOut,
    destinationBalance: destination === transferIn - fulfilled,
    transfersConserveQuantity: transferOut === transferIn,
    totalBalance: total === expectedTotal,
    weightedAverageCost: unitCost === 5000n * 10_000n,
    cogs: cogs === expectedCogs,
    inventoryValue: inventoryValue === expectedValue,
    controlledFixture:
      purchased === 100n * 1_000_000n &&
      transferOut === 30n * 1_000_000n &&
      fulfilled === 20n * 1_000_000n,
  };
  return {
    checks,
    passed: Object.values(checks).every(Boolean),
    expected: {
      totalOnHand: "80",
      sourceOnHand: "70",
      destinationOnHand: "10",
      costOfGoodsSold: "100000",
      inventoryValue: "400000",
    },
    actual: {
      totalOnHand: format(total, 6),
      expectedTotalOnHand: format(expectedTotal, 6),
      expectedInventoryValue: format(expectedValue, 4),
      expectedCostOfGoodsSold: format(expectedCogs, 4),
    },
  };
}

function format(value, places) {
  const factor = 10n ** BigInt(places);
  const whole = value / factor;
  const fraction = String(value % factor)
    .padStart(places, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}
