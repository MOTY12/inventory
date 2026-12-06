import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { SalesOrderExportProcessor } from "../dist/sales/sales-order-export.processor.js";
import {
  salesOrderExportHeaderRow,
  serializeSalesOrderExportRow,
} from "../dist/sales/sales-order-export-csv.js";
import {
  projectDawnExportQueueName,
  SalesOrderExportsService,
} from "../dist/sales/sales-order-exports.service.js";

test("sales-order export contract has its documented ordered columns", () => {
  assert.equal(
    salesOrderExportHeaderRow(),
    '"Order ID","Order Number","Customer ID","Customer Name","Warehouse ID","Warehouse Name","Order Status","Order Date","Currency","Subtotal","Total","Created At","Updated At"\r\n',
  );
});

test("sales-order export preserves four-place decimals and neutralizes formula text", () => {
  const row = serializeSalesOrderExportRow({
    id: "00000000-0000-4000-8000-000000000001",
    number: "PD-000001",
    status: "DRAFT",
    orderDate: new Date("2025-01-02T00:00:00.000Z"),
    currency: "NGN",
    subtotal: { toFixed: () => "123.4500" },
    total: { toFixed: () => "123.4500" },
    createdAt: new Date("2025-01-02T03:04:05.006Z"),
    updatedAt: new Date("2025-01-02T03:04:05.006Z"),
    customer: { id: "customer-id", name: '=HYPERLINK("https://example.test")' },
    warehouse: { id: "warehouse-id", name: "Synthetic Warehouse" },
  });
  assert.match(row, /"'=HYPERLINK\(""https:\/\/example\.test""\)"/);
  assert.match(row, /,123\.4500,123\.4500,/);
  assert.match(row, /2025-01-02T03:04:05\.006Z/);
});

test("baseline sales-order export uses deterministic OFFSET batches of configured size", async () => {
  let query;
  const processor = new SalesOrderExportProcessor(
    {
      salesOrder: {
        findMany: async (value) => {
          query = value;
          return [];
        },
      },
    },
    {},
  );
  await processor.fetchBatch(
    "organization-id",
    ["warehouse-a", "warehouse-b"],
    {
      status: "DRAFT",
      customerId: "customer-id",
      from: "2025-01-01",
      to: "2025-12-31",
      q: "PD-",
    },
    500,
    7,
  );
  assert.equal(query.skip, 3500);
  assert.equal(query.take, 500);
  assert.deepEqual(query.orderBy, [{ createdAt: "desc" }, { id: "desc" }]);
  assert.deepEqual(query.where, {
    organizationId: "organization-id",
    warehouseId: { in: ["warehouse-a", "warehouse-b"] },
    status: "DRAFT",
    customerId: "customer-id",
    orderDate: { gte: new Date("2025-01-01"), lte: new Date("2025-12-31") },
    number: { contains: "PD-", mode: "insensitive" },
  });
});

test("baseline sales-order export with no granted warehouse yields no rows", async () => {
  let called = false;
  const processor = new SalesOrderExportProcessor(
    {
      salesOrder: {
        findMany: async () => {
          called = true;
          return [];
        },
      },
    },
    {},
  );
  assert.deepEqual(
    await processor.fetchBatch("organization-id", [], {}, 500, 0),
    [],
  );
  assert.equal(called, false);
});

test("worker streams full and final partial baseline batches into the contract CSV", async () => {
  const row = {
    id: "export-id",
    organizationId: "organization-id",
    requestedByUserId: "owner-id",
    retrySequence: 0,
    status: "PENDING",
    warehouseScope: ["warehouse-id"],
    filters: {},
    batchSize: 500,
  };
  const stored = [];
  const calls = [];
  const prisma = {
    salesOrderExport: {
      findUnique: async () => row,
      update: async ({ data }) => Object.assign(row, data),
      updateMany: async ({ data }) => {
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    membership: {
      findFirst: async () => ({ id: "membership-id", role: "OWNER" }),
    },
    warehouse: { findMany: async () => [{ id: "warehouse-id" }] },
  };
  const storage = {
    putFile: async (_key, path, length) => {
      const content = await readFile(path);
      stored.push({ content, length });
    },
  };
  const processor = new SalesOrderExportProcessor(prisma, storage);
  let offset = 0;
  processor.fetchBatch = async (_org, _scope, _filters, size, batch) => {
    calls.push({ size, batch });
    const length = Math.min(size, 705 - offset);
    const orders = Array.from({ length }, (_, index) => {
      const number = offset + index + 1;
      return {
        id: `order-${number}`,
        number: `PD-${String(number).padStart(6, "0")}`,
        status: "DRAFT",
        orderDate: new Date("2025-01-01T00:00:00.000Z"),
        currency: "NGN",
        subtotal: { toFixed: () => "10.0000" },
        total: { toFixed: () => "10.0000" },
        createdAt: new Date("2025-01-01T00:00:00.000Z"),
        updatedAt: new Date("2025-01-01T00:00:00.000Z"),
        customer: { id: "customer-id", name: "Synthetic Customer" },
        warehouse: { id: "warehouse-id", name: "Synthetic Warehouse" },
      };
    });
    offset += length;
    return orders;
  };

  await processor.process({
    data: { exportId: row.id, retrySequence: 0 },
    attemptsMade: 0,
  });

  assert.deepEqual(calls, [
    { size: 500, batch: 0 },
    { size: 500, batch: 1 },
  ]);
  assert.equal(row.status, "COMPLETED");
  assert.equal(row.rowCount, 705);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].length, stored[0].content.length);
  const csv = stored[0].content.toString("utf8");
  assert.ok(csv.startsWith('\uFEFF"Order ID"'));
  assert.ok(csv.includes('"order-705"'));
  assert.equal(csv.split("\r\n").filter(Boolean).length, 706);
});

test("missing export migration keeps the API alive and returns a stable 503", async () => {
  const original = {
    enabled: process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED,
    worker: process.env.SALES_ORDER_EXPORT_WORKER_ENABLED,
    database: process.env.DATABASE_CONNECT_ON_STARTUP,
  };
  process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED = "true";
  process.env.SALES_ORDER_EXPORT_WORKER_ENABLED = "true";
  delete process.env.DATABASE_CONNECT_ON_STARTUP;
  try {
    const service = new SalesOrderExportsService(
      { $queryRaw: async () => [{ table_name: null }] },
      {},
      {},
    );
    await service.onModuleInit();
    await assert.rejects(
      service.create({}, {}, "idempotency-key"),
      (error) => error.getStatus?.() === 503,
    );
  } finally {
    if (original.enabled === undefined)
      delete process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED;
    else process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED = original.enabled;
    if (original.worker === undefined)
      delete process.env.SALES_ORDER_EXPORT_WORKER_ENABLED;
    else process.env.SALES_ORDER_EXPORT_WORKER_ENABLED = original.worker;
    if (original.database === undefined)
      delete process.env.DATABASE_CONNECT_ON_STARTUP;
    else process.env.DATABASE_CONNECT_ON_STARTUP = original.database;
  }
});

test("sales-order export worker is opt-in when its feature flag is unset", async () => {
  const original = {
    enabled: process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED,
    nodeEnv: process.env.NODE_ENV,
  };
  delete process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED;
  process.env.NODE_ENV = "development";
  try {
    let schemaChecked = false;
    const service = new SalesOrderExportsService(
      {
        $queryRaw: async () => {
          schemaChecked = true;
          return [{ table_name: "sales_order_exports" }];
        },
      },
      {},
      {},
    );
    await service.onModuleInit();
    assert.equal(schemaChecked, false);
    assert.throws(
      () => service.requireEnabled(),
      (error) => error.getStatus?.() === 403,
    );
  } finally {
    if (original.enabled === undefined)
      delete process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED;
    else process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED = original.enabled;
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
  }
});

test("export cleanup contains a missing-table/database error", async () => {
  const service = new SalesOrderExportsService(
    {
      salesOrderExport: {
        findMany: async () => {
          throw new Error('relation "sales_order_exports" does not exist');
        },
      },
    },
    {},
    {},
  );
  await assert.doesNotReject(service.cleanupExpired());
});

test("queue name uses a validated environment-specific namespace", () => {
  assert.equal(
    projectDawnExportQueueName({ PROJECT_DAWN_QUEUE_NAMESPACE: "qa-blue" }),
    "qa-blue-project-dawn-sales-order-exports",
  );
  assert.equal(
    projectDawnExportQueueName({ NODE_ENV: "production" }),
    "production-project-dawn-sales-order-exports",
  );
  assert.throws(
    () =>
      projectDawnExportQueueName({ PROJECT_DAWN_QUEUE_NAMESPACE: "bad:name" }),
    /PROJECT_DAWN_QUEUE_NAMESPACE/,
  );
});

test("export list filters authorization before slicing and total calculation", async () => {
  const original = process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED;
  process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED = "true";
  try {
    const exportRows = [
      {
        id: "revoked-requester-newer",
        requestedByUserId: "revoked-user",
        warehouseScope: ["warehouse-a"],
        requestedAt: new Date("2026-02-03T00:00:00.000Z"),
      },
      {
        id: "outside-current-scope",
        requestedByUserId: "scoped-manager",
        warehouseScope: ["warehouse-b"],
        requestedAt: new Date("2026-02-02T00:00:00.000Z"),
      },
      {
        id: "accessible-older",
        requestedByUserId: "active-owner",
        warehouseScope: ["warehouse-a"],
        requestedAt: new Date("2026-02-01T00:00:00.000Z"),
      },
    ];
    const queries = [];
    const prisma = {
      salesOrderExport: {
        findMany: async (query) => {
          queries.push(query);
          if (query.where.id?.in)
            return exportRows.filter((row) =>
              query.where.id.in.includes(row.id),
            );
          return exportRows;
        },
        count: async () => {
          throw new Error(
            "count must use the authorized set, not tenant total",
          );
        },
      },
      membership: {
        findMany: async () => [
          { userId: "active-owner", role: "OWNER" },
          { userId: "scoped-manager", role: "MANAGER" },
        ],
      },
      warehouse: {
        findMany: async () => [{ id: "warehouse-a" }, { id: "warehouse-b" }],
      },
      membershipWarehouseGrant: {
        findMany: async ({ where }) => {
          const grants = [
            { userId: "current-user", warehouseId: "warehouse-a" },
            { userId: "scoped-manager", warehouseId: "warehouse-b" },
          ];
          const userIds =
            typeof where.userId === "string" ? [where.userId] : where.userId.in;
          return grants.filter((grant) => userIds.includes(grant.userId));
        },
      },
    };
    const service = new SalesOrderExportsService(prisma, {}, {});
    service.schemaAvailable = true;
    service.serialize = (row) => ({ id: row.id });
    const result = await service.list(
      {
        organizationId: "org-id",
        userId: "current-user",
        role: "SALES",
      },
      1,
      1,
    );
    assert.deepEqual(result, {
      data: [{ id: "accessible-older" }],
      total: 1,
      page: 1,
      page_size: 1,
    });
    assert.equal("skip" in queries[0], false);
    assert.equal("take" in queries[0], false);
  } finally {
    if (original === undefined)
      delete process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED;
    else process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED = original;
  }
});
