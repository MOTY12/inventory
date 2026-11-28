import assert from "node:assert/strict";
import pg from "pg";
import { expect, test } from "@playwright/test";
import {
  acquireRunLock,
  loadManifest,
  saveManifest,
} from "../../../scripts/qa/manifest.mjs";
import { reconcileInventoryLifecycle } from "../../../scripts/qa/inventory-reconciliation.mjs";
import { runQaPreflight } from "../../../scripts/qa/preflight.mjs";
import { loadQaBrowserRun, signInQaOwner } from "../support/qa-browser.mjs";
import { assertOperationalFixture } from "../support/operational-fixtures.mjs";

const { Client } = pg;
const env = process.env;
const valueForBalance = (quantity, cost) => {
  const [wholeQuantity, quantityFraction = ""] = quantity.split(".");
  const [wholeCost, costFraction = ""] = cost.split(".");
  const scaledQuantity =
    BigInt(wholeQuantity) * 1_000_000n +
    BigInt(quantityFraction.padEnd(6, "0"));
  const scaledCost =
    BigInt(wholeCost) * 10_000n + BigInt(costFraction.padEnd(4, "0"));
  const amount = (scaledQuantity * scaledCost) / 1_000_000n;
  const whole = amount / 10_000n;
  const fraction = String(amount % 10_000n)
    .padStart(4, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
};
const addMoney = (left, right) => {
  const scaled = (value) => {
    const [whole, fraction = ""] = value.split(".");
    return BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, "0"));
  };
  const total = scaled(left) + scaled(right);
  const whole = total / 10_000n;
  const fraction = String(total % 10_000n)
    .padStart(4, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
};

async function selectEntity(page, label, value) {
  const input = page.getByRole("combobox", { name: label });
  await input.fill(value);
  await page.getByRole("option", { name: new RegExp(value) }).click();
}

async function selectProduct(page, value) {
  const input = page.getByRole("combobox", { name: "Product" });
  await input.fill(value);
  await page.getByRole("option", { name: new RegExp(value) }).click();
}

async function saveDocument(runPath, runId, collection, record, stage) {
  const unlock = await acquireRunLock(runId);
  try {
    const manifest = await loadManifest(runPath);
    const rows = manifest.resources[collection];
    const known = rows.find((item) => item.label === record.label);
    if (known && known.id !== record.id)
      throw new Error(`QA ${collection} identity changed for this run`);
    if (!known) rows.push(record);
    manifest.scenarioResult.completedStages ??= [];
    if (!manifest.scenarioResult.completedStages.includes(stage))
      manifest.scenarioResult.completedStages.push(stage);
    manifest.stage = `browser:${stage}`;
    await saveManifest(manifest, runPath);
  } finally {
    await unlock();
  }
}

test("purchase, transfer, reservation, picking, fulfillment and stock reconcile", async ({
  page,
}) => {
  const preflight = await runQaPreflight(env);
  if (preflight.status !== "READY")
    throw new Error("QA preflight is not READY; no browser workflow may run");
  const { manifest, runPath, runId, organizationId } = await loadQaBrowserRun(
    "operational-browser",
    env,
  );
  const fixture = assertOperationalFixture(manifest);
  if (manifest.scenarioResult.completedStages?.length)
    throw new Error(
      "This QA browser run has mutations already recorded. Inspect its manifest and persisted documents before resuming; use a fresh approved run for a new execution.",
    );
  if (!env.DATABASE_URL)
    throw new Error(
      "DATABASE_URL is required for read-only ledger reconciliation",
    );
  await signInQaOwner(page, organizationId, env);

  await page.goto("/purchase-orders/new");
  const product = manifest.resources.products.find(
    (row) => row.id === fixture.productId,
  );
  const supplier = manifest.resources.suppliers.find(
    (row) => row.id === fixture.supplierId,
  );
  const source = manifest.resources.warehouses.find(
    (row) => row.id === fixture.sourceWarehouseId,
  );
  await selectEntity(page, "Supplier", supplier.name);
  await selectEntity(page, "Receiving warehouse", source.name);
  await selectProduct(page, product.sku);
  await page.getByLabel("Unit").selectOption(fixture.unitId);
  await page.getByLabel("Quantity").fill("100");
  await page.getByLabel("Unit cost").fill("5000");
  await expect(page.getByText(/NGN 500000/)).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/purchase-orders\/[0-9a-f-]+$/i);
  const poId = page.url().split("/").at(-1);
  await saveDocument(
    runPath,
    runId,
    "purchaseOrders",
    { id: poId, label: "browser-purchase" },
    "purchase-draft",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Submit order" }).click();
  await expect(page.getByText("Purchase order submitted.")).toBeVisible();
  for (const [quantity, stage] of [
    ["60", "purchase-partial"],
    ["40", "purchase-received"],
  ]) {
    await page
      .getByLabel(`Receive quantity for ${product.name}`)
      .fill(quantity);
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Post goods receipt" }).click();
    await expect(
      page.getByText("Goods received and inventory updated."),
    ).toBeVisible();
    await saveDocument(
      runPath,
      runId,
      "purchaseOrders",
      { id: poId, label: "browser-purchase" },
      stage,
    );
  }

  await page.goto("/transfers/new");
  const destination = manifest.resources.warehouses.find(
    (row) => row.id === fixture.destinationWarehouseId,
  );
  await selectEntity(page, "Source warehouse", source.name);
  await selectEntity(page, "Destination warehouse", destination.name);
  await selectProduct(page, product.sku);
  await page.getByLabel("Transfer quantity").fill("30");
  await page.getByLabel("Notes").fill(`QA ${runId}`);
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/transfers\/[0-9a-f-]+$/i);
  const transferId = page.url().split("/").at(-1);
  await saveDocument(
    runPath,
    runId,
    "transfers",
    { id: transferId, label: "browser-transfer" },
    "transfer-draft",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Submit transfer" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Dispatch all quantities" }).click();
  await expect(page.getByText("Transfer dispatched.")).toBeVisible();
  for (const [quantity, stage] of [
    ["10", "transfer-partial"],
    ["20", "transfer-received"],
  ]) {
    await page.getByLabel(`Receive ${product.name}`).fill(quantity);
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Post receipt" }).click();
    await expect(page.getByText("Receipt posted.")).toBeVisible();
    await saveDocument(
      runPath,
      runId,
      "transfers",
      { id: transferId, label: "browser-transfer" },
      stage,
    );
  }

  await page.goto("/sales-orders/new");
  const customer = manifest.resources.customers.find(
    (row) => row.id === fixture.customerId,
  );
  await selectEntity(page, "Customer", customer.name);
  await selectEntity(page, "Fulfillment warehouse", destination.name);
  await selectProduct(page, product.sku);
  await page.getByLabel("Quantity").fill("20");
  await page.getByLabel("Unit price").fill("8000");
  await expect(page.getByText(/NGN 160000/)).toBeVisible();
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page).toHaveURL(/\/sales-orders\/[0-9a-f-]+$/i);
  const orderId = page.url().split("/").at(-1);
  await saveDocument(
    runPath,
    runId,
    "salesOrders",
    { id: orderId, label: "browser-sales-order" },
    "sales-draft",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Confirm and reserve" }).click();
  await expect(
    page.getByText("Order confirmed and stock reserved."),
  ).toBeVisible();
  await saveDocument(
    runPath,
    runId,
    "salesOrders",
    { id: orderId, label: "browser-sales-order" },
    "sales-confirmed",
  );
  for (const [quantity, stage] of [
    ["8", "sales-partial"],
    ["12", "sales-fulfilled"],
  ]) {
    await page.getByLabel(`Pick ${product.name}`).fill(quantity);
    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Confirm selected pick" }).click();
    await expect(
      page.getByText(
        "Picked quantities confirmed and are ready for fulfillment.",
      ),
    ).toBeVisible();
    await page.getByLabel(`Fulfill ${product.name}`).fill(quantity);
    page.once("dialog", (dialog) => dialog.accept());
    await page
      .getByRole("button", { name: "Post selected fulfillment" })
      .click();
    await expect(
      page.getByText(
        "Fulfillment posted; stock and reservations have been updated.",
      ),
    ).toBeVisible();
    await saveDocument(
      runPath,
      runId,
      "salesOrders",
      { id: orderId, label: "browser-sales-order" },
      stage,
    );
  }

  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    const balances = await client.query(
      `SELECT warehouse_id AS "warehouseId", on_hand::text AS "onHand", reserved::text AS "reserved", average_cost::text AS "averageCost"
         FROM inventory_balances WHERE organization_id = $1 AND product_id = $2 AND warehouse_id = ANY($3::uuid[])`,
      [
        organizationId,
        fixture.productId,
        [fixture.sourceWarehouseId, fixture.destinationWarehouseId],
      ],
    );
    const byWarehouse = new Map(
      balances.rows.map((row) => [row.warehouseId, row]),
    );
    assert.equal(
      balances.rowCount,
      2,
      "Both fixture warehouse balances must be persisted",
    );
    assert.equal(
      byWarehouse.get(fixture.sourceWarehouseId)?.reserved,
      "0.000000",
    );
    assert.equal(
      byWarehouse.get(fixture.destinationWarehouseId)?.reserved,
      "0.000000",
    );
    const movements = await client.query(
      `SELECT movement_type AS type, SUM(ABS(quantity_delta))::numeric(20,6)::text AS quantity,
              ROUND(SUM(ABS(quantity_delta) * COALESCE(cost_per_base_unit, 0)), 4)::numeric(20,4)::text AS value
         FROM stock_movements WHERE organization_id = $1 AND product_id = $2 AND warehouse_id = ANY($3::uuid[])
         GROUP BY movement_type`,
      [
        organizationId,
        fixture.productId,
        [fixture.sourceWarehouseId, fixture.destinationWarehouseId],
      ],
    );
    const movement = new Map(movements.rows.map((row) => [row.type, row]));
    assert.equal(movement.get("RECEIPT")?.quantity, "100.000000");
    assert.equal(movement.get("TRANSFER_OUT")?.quantity, "30.000000");
    assert.equal(movement.get("TRANSFER_IN")?.quantity, "30.000000");
    assert.equal(movement.get("SALE_FULFILLMENT")?.quantity, "20.000000");
    const result = reconcileInventoryLifecycle({
      purchased: movement.get("RECEIPT").quantity,
      transferOut: movement.get("TRANSFER_OUT").quantity,
      transferIn: movement.get("TRANSFER_IN").quantity,
      fulfilled: movement.get("SALE_FULFILLMENT").quantity,
      sourceOnHand: byWarehouse.get(fixture.sourceWarehouseId).onHand,
      destinationOnHand: byWarehouse.get(fixture.destinationWarehouseId).onHand,
      weightedAverageCost: byWarehouse.get(fixture.sourceWarehouseId)
        .averageCost,
      costOfGoodsSold: movement.get("SALE_FULFILLMENT").value,
      inventoryValue: addMoney(
        valueForBalance(
          byWarehouse.get(fixture.sourceWarehouseId).onHand,
          byWarehouse.get(fixture.sourceWarehouseId).averageCost,
        ),
        valueForBalance(
          byWarehouse.get(fixture.destinationWarehouseId).onHand,
          byWarehouse.get(fixture.destinationWarehouseId).averageCost,
        ),
      ),
    });
    assert.equal(result.passed, true, JSON.stringify(result));
  } finally {
    await client.end();
  }
  await saveDocument(
    runPath,
    runId,
    "salesOrders",
    { id: orderId, label: "browser-sales-order" },
    "inventory-reconciled",
  );
});
