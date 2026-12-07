import assert from "node:assert/strict";
import test from "node:test";
import {
  PROJECT_DAWN_ORG_NAME,
  PROJECT_DAWN_ORG_SLUG,
  assertSyntheticMasterRecord,
  acquireProjectDawnLock,
  insertOrResumeSyntheticBatch,
  resolveSyntheticUnit,
  resetSyntheticOrganization,
  validateSyntheticOrderBatch,
} from "./project-dawn-seed-data.mjs";

const makeRecord = () => ({
  id: "00000000-0000-4000-8000-000000000001",
  organizationId: "org-id",
  customerId: "customer-id",
  warehouseId: "warehouse-id",
  number: "PD-000020",
  status: "CANCELLED",
  orderDate: new Date("2025-01-01T00:00:00.000Z"),
  currency: "NGN",
  subtotal: "10.0000",
  total: "10.0000",
  createdByUserId: "owner-id",
  createdAt: new Date("2025-01-01T00:00:00.000Z"),
});

const makeLine = () => ({
  id: "00000000-0000-4000-8000-000000000002",
  organizationId: "org-id",
  salesOrderId: "00000000-0000-4000-8000-000000000001",
  productId: "product-id",
  unitId: "unit-id",
  productName: "Synthetic Product",
  sku: "PD-SKU-001",
  unitCode: "PCS",
  orderedQuantity: "1.000000",
  baseQuantity: "1.000000",
  unitPrice: "10.0000",
  lineTotal: "10.0000",
  createdAt: new Date("2025-01-01T00:00:00.000Z"),
});

test("resumed synthetic batches accept matching rows and expected cancellations", () => {
  const order = makeRecord();
  const line = makeLine();
  assert.doesNotThrow(() =>
    validateSyntheticOrderBatch([order], [order], [line], [line]),
  );
  assert.throws(
    () =>
      validateSyntheticOrderBatch(
        [order],
        [{ ...order, total: "11.0000" }],
        [line],
        [line],
      ),
    /mismatch/,
  );
});

test("master record comparison treats Prisma integer fields as integers", () => {
  assert.doesNotThrow(() =>
    assertSyntheticMasterRecord({ precision: 0 }, { precision: 0 }, "PCS"),
  );
  assert.throws(
    () =>
      assertSyntheticMasterRecord({ precision: 2 }, { precision: 0 }, "PCS"),
    /PCS\.precision/,
  );
});

test("master record comparison normalizes only explicitly decimal fields", () => {
  assert.doesNotThrow(() =>
    assertSyntheticMasterRecord(
      { defaultSalePrice: { toString: () => "1000.0000" } },
      { defaultSalePrice: "1000" },
      "PD-SKU-001",
      ["defaultSalePrice"],
    ),
  );
  assert.throws(
    () =>
      assertSyntheticMasterRecord(
        { name: "01" },
        { name: "1" },
        "synthetic customer",
      ),
    /synthetic customer\.name/,
  );
});

test("conflicting PCS precision selects a separate synthetic unit without updating PCS", async () => {
  const calls = [];
  const units = {
    PCS: {
      code: "PCS",
      name: "Pieces",
      precision: 2,
      status: "ACTIVE",
    },
    "PD-PCS": {
      code: "PD-PCS",
      name: "Project Dawn Pieces",
      precision: 0,
      status: "ACTIVE",
    },
  };
  const tx = {
    unit: {
      upsert: async ({ where, create, update }) => {
        const code = where.organizationId_code.code;
        calls.push({ code, create, update });
        return units[code] ?? { ...create, status: "ACTIVE" };
      },
    },
  };
  const result = await resolveSyntheticUnit(tx, "org-id");
  assert.equal(result.unit.code, "PD-PCS");
  assert.equal(result.skuPrefix, "PD-SAFE-SKU");
  assert.deepEqual(units.PCS, {
    code: "PCS",
    name: "Pieces",
    precision: 2,
    status: "ACTIVE",
  });
  assert.deepEqual(
    calls.map((call) => call.code),
    ["PCS", "PD-PCS"],
  );
  assert.deepEqual(
    calls.map((call) => call.update),
    [{}, {}],
  );
});

test("interrupted order/line batches can be resumed without duplicates", async () => {
  const order = makeRecord();
  const line = makeLine();
  const state = { orders: new Map([[order.id, order]]), lines: new Map() };
  const prisma = {
    $transaction: async (callback) => {
      const next = {
        orders: new Map(state.orders),
        lines: new Map(state.lines),
      };
      const tx = {
        salesOrder: {
          createMany: async ({ data }) => {
            for (const row of data)
              if (!next.orders.has(row.id)) next.orders.set(row.id, row);
          },
          findMany: async () => [...next.orders.values()],
        },
        salesOrderLine: {
          createMany: async ({ data }) => {
            for (const row of data)
              if (!next.lines.has(row.id)) next.lines.set(row.id, row);
          },
          findMany: async () => [...next.lines.values()],
        },
      };
      const result = await callback(tx);
      state.orders = next.orders;
      state.lines = next.lines;
      return result;
    },
  };
  await insertOrResumeSyntheticBatch(prisma, [order], [line]);
  await insertOrResumeSyntheticBatch(prisma, [order], [line]);
  assert.equal(state.orders.size, 1);
  assert.equal(state.lines.size, 1);
});

function resetDatabase({ unsafe = false, failAtOrderDelete = false } = {}) {
  const calls = [];
  const state = { salesOrders: 4, audits: 4, outbox: 4, idempotency: 4 };
  const prisma = {
    $transaction: async (callback, options) => {
      calls.push({ type: "transaction", options });
      const before = { ...state };
      const tx = {
        organization: {
          findUnique: async ({ where }) => {
            calls.push({ type: "organization", where });
            return { id: "org-id", name: PROJECT_DAWN_ORG_NAME };
          },
        },
        $queryRaw: async (strings) => {
          calls.push({ type: "lock-orders", sql: strings.join("") });
          return [];
        },
        salesOrder: {
          findFirst: async () => (unsafe ? { id: "progressed" } : null),
          deleteMany: async () => {
            calls.push({ type: "delete-orders" });
            if (failAtOrderDelete) throw new Error("simulated delete failure");
            const count = state.salesOrders;
            state.salesOrders = 0;
            return { count };
          },
        },
        auditEvent: {
          deleteMany: async () => {
            calls.push({ type: "delete-audit" });
            state.audits = 0;
          },
        },
        outboxEvent: {
          deleteMany: async () => {
            calls.push({ type: "delete-outbox" });
            state.outbox = 0;
          },
        },
        idempotencyRecord: {
          deleteMany: async () => {
            calls.push({ type: "delete-idempotency" });
            state.idempotency = 0;
          },
        },
      };
      try {
        return await callback(tx);
      } catch (error) {
        Object.assign(state, before);
        throw error;
      }
    },
  };
  return { prisma, calls, state };
}

test("synthetic reset checks safety and deletes atomically inside a serializable transaction", async () => {
  const { prisma, calls, state } = resetDatabase();
  const result = await resetSyntheticOrganization(prisma);
  assert.deepEqual(result, {
    deleted: 4,
    organization: PROJECT_DAWN_ORG_SLUG,
  });
  assert.equal(calls[0].type, "transaction");
  assert.equal(calls[0].options.isolationLevel, "Serializable");
  assert.ok(
    calls.some(
      (call) => call.type === "lock-orders" && call.sql.includes("FOR UPDATE"),
    ),
  );
  assert.deepEqual(state, {
    salesOrders: 0,
    audits: 0,
    outbox: 0,
    idempotency: 0,
  });
});

test("synthetic reset refuses progressed orders without deleting any records", async () => {
  const { prisma, calls, state } = resetDatabase({ unsafe: true });
  await assert.rejects(
    resetSyntheticOrganization(prisma),
    /progressed beyond draft/,
  );
  assert.equal(
    calls.some((call) => call.type.startsWith("delete-")),
    false,
  );
  assert.deepEqual(state, {
    salesOrders: 4,
    audits: 4,
    outbox: 4,
    idempotency: 4,
  });
});

test("synthetic reset rolls all cleanup back when a later delete fails", async () => {
  const { prisma, state } = resetDatabase({ failAtOrderDelete: true });
  await assert.rejects(
    resetSyntheticOrganization(prisma),
    /simulated delete failure/,
  );
  assert.deepEqual(state, {
    salesOrders: 4,
    audits: 4,
    outbox: 4,
    idempotency: 4,
  });
});

test("Project Dawn lock is exclusive and releases its dedicated PostgreSQL connection", async () => {
  const queries = [];
  let connectionOptions;
  class FakeClient {
    constructor(options) {
      connectionOptions = options;
    }
    async connect() {
      queries.push({ type: "connect" });
    }
    async query(sql, values) {
      queries.push({ type: "query", sql, values });
      return { rows: [{ acquired: true }] };
    }
    async end() {
      queries.push({ type: "end" });
    }
  }
  const release = await acquireProjectDawnLock(
    "postgresql://local:pw@localhost:5433/inventory_project_dawn?schema=public",
    FakeClient,
  );
  assert.equal(
    new URL(connectionOptions.connectionString).searchParams.has("schema"),
    false,
  );
  await release();
  assert.ok(
    queries.some((query) => query.sql?.includes("pg_try_advisory_lock")),
  );
  assert.ok(queries.some((query) => query.sql?.includes("pg_advisory_unlock")));
  assert.equal(queries.at(-1).type, "end");
});
