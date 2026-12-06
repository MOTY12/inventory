import { createHash } from "node:crypto";
import "dotenv/config";
import {
  acquireProjectDawnLock,
  PROJECT_DAWN_DATABASE,
  PROJECT_DAWN_ORDER_COUNT,
  PROJECT_DAWN_ORG_NAME,
  PROJECT_DAWN_ORG_SLUG,
  insertOrResumeSyntheticBatch,
  resetSyntheticOrganization,
} from "./project-dawn-seed-data.mjs";

const EXPECTED_COUNT = PROJECT_DAWN_ORDER_COUNT;
const SEED = 0x50524f4a;
const BRANCH_NAMES = ["North", "Central", "South"];
const CUSTOMER_NAMES = Array.from(
  { length: 100 },
  (_, index) => `Synthetic Customer ${String(index + 1).padStart(3, "0")}`,
);
const PRODUCT_NAMES = Array.from(
  { length: 20 },
  (_, index) => `Synthetic Product ${String(index + 1).padStart(2, "0")}`,
);

function assertSafeTarget() {
  if (process.env.NODE_ENV === "production")
    throw new Error("Refusing to run in production");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const url = new URL(process.env.DATABASE_URL);
  const host = url.hostname.toLowerCase();
  if (!new Set(["localhost", "127.0.0.1", "::1"]).has(host))
    throw new Error(
      "Project Dawn data is allowed only on a local PostgreSQL host",
    );
  if (decodeURIComponent(url.pathname.slice(1)) !== PROJECT_DAWN_DATABASE)
    throw new Error(
      `DATABASE_URL must target the dedicated ${PROJECT_DAWN_DATABASE} database`,
    );
  const schema =
    process.env.DATABASE_SCHEMA ?? url.searchParams.get("schema") ?? "public";
  if (schema !== "public")
    throw new Error(
      "Project Dawn generator requires the dedicated database public schema",
    );
  return url;
}

function requireConfirmation(flag) {
  if (!process.argv.includes(flag))
    throw new Error(`Explicit confirmation required: ${flag}`);
}

function stableUuid(value) {
  const bytes = createHash("sha256")
    .update(`project-dawn-v1:${value}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

function moneyFromCents(value) {
  const cents = BigInt(value).toString();
  return `${cents.slice(0, -2)}.${cents.slice(-2).padStart(2, "0")}00`;
}

function assertRecord(actual, expected, label) {
  for (const [field, value] of Object.entries(expected)) {
    const actualValue = actual[field];
    const actualText =
      typeof actualValue?.toFixed === "function"
        ? actualValue.toFixed(4)
        : actualValue;
    const normalize = (text) =>
      typeof text === "string" && text.includes(".")
        ? text.replace(/0+$/, "").replace(/\.$/, "")
        : text;
    const normalizedActual = normalize(actualText);
    const normalizedExpected = normalize(value);
    if (normalizedActual !== normalizedExpected)
      throw new Error(
        `Synthetic master data mismatch at ${label}.${field}; refusing to overwrite existing data`,
      );
  }
}

async function ensureMasterData(prisma, owner) {
  return prisma.$transaction(
    async (tx) => {
      const org = await tx.organization.upsert({
        where: { slug: PROJECT_DAWN_ORG_SLUG },
        create: { name: PROJECT_DAWN_ORG_NAME, slug: PROJECT_DAWN_ORG_SLUG },
        update: {},
      });
      if (org.name !== PROJECT_DAWN_ORG_NAME)
        throw new Error(
          "Reserved Project Dawn organization has an unexpected name",
        );

      let membership = await tx.membership.findUnique({
        where: {
          organizationId_userId: {
            organizationId: org.id,
            userId: owner.id,
          },
        },
      });
      if (!membership) {
        const memberships = await tx.membership.count({
          where: { organizationId: org.id },
        });
        const existingData = await Promise.all([
          tx.branch.count({ where: { organizationId: org.id } }),
          tx.warehouse.count({ where: { organizationId: org.id } }),
          tx.unit.count({ where: { organizationId: org.id } }),
          tx.category.count({ where: { organizationId: org.id } }),
          tx.product.count({ where: { organizationId: org.id } }),
          tx.customer.count({ where: { organizationId: org.id } }),
          tx.salesOrder.count({ where: { organizationId: org.id } }),
        ]);
        if (memberships || existingData.some(Boolean))
          throw new Error(
            "Synthetic organization has unexpected membership/data; refusing to assign a new owner",
          );
        membership = await tx.membership.create({
          data: {
            organizationId: org.id,
            userId: owner.id,
            role: "OWNER",
            status: "ACTIVE",
          },
        });
      }
      if (membership.role !== "OWNER" || membership.status !== "ACTIVE")
        throw new Error(
          "Configured Project Dawn user must already be an active OWNER of the synthetic organization",
        );

      const branches = [];
      for (const name of BRANCH_NAMES) {
        const branchName = `Synthetic ${name} Branch`;
        const branch = await tx.branch.upsert({
          where: {
            organizationId_name: {
              organizationId: org.id,
              name: branchName,
            },
          },
          create: { organizationId: org.id, name: branchName },
          update: {},
        });
        assertRecord(branch, { status: "ACTIVE" }, branchName);
        branches.push(branch);
      }

      const warehouses = [];
      for (const [index, branch] of branches.entries()) {
        const number = index + 1;
        const warehouse = await tx.warehouse.upsert({
          where: {
            organizationId_code: {
              organizationId: org.id,
              code: `PD-WH-${number}`,
            },
          },
          create: {
            organizationId: org.id,
            branchId: branch.id,
            name: `Synthetic Warehouse ${number}`,
            code: `PD-WH-${number}`,
          },
          update: {},
        });
        assertRecord(
          warehouse,
          {
            branchId: branch.id,
            name: `Synthetic Warehouse ${number}`,
            status: "ACTIVE",
          },
          warehouse.code,
        );
        warehouses.push(warehouse);
      }

      const unit = await tx.unit.upsert({
        where: { organizationId_code: { organizationId: org.id, code: "PCS" } },
        create: {
          organizationId: org.id,
          code: "PCS",
          name: "Pieces",
          precision: 0,
        },
        update: {},
      });
      assertRecord(
        unit,
        { name: "Pieces", precision: 0, status: "ACTIVE" },
        "PCS",
      );
      const category = await tx.category.upsert({
        where: {
          organizationId_name: {
            organizationId: org.id,
            name: "Synthetic Goods",
          },
        },
        create: { organizationId: org.id, name: "Synthetic Goods" },
        update: {},
      });
      assertRecord(category, { status: "ACTIVE" }, "Synthetic Goods");

      const products = [];
      for (let index = 0; index < PRODUCT_NAMES.length; index += 1) {
        const name = PRODUCT_NAMES[index];
        const sku = `PD-SKU-${String(index + 1).padStart(3, "0")}`;
        const product = await tx.product.upsert({
          where: {
            organizationId_skuNormalized: {
              organizationId: org.id,
              skuNormalized: sku,
            },
          },
          create: {
            organizationId: org.id,
            name,
            sku,
            skuNormalized: sku,
            type: "STOCKED",
            categoryId: category.id,
            baseUnitId: unit.id,
            trackInventory: true,
            defaultSalePrice: "1000.0000",
            saleCurrency: "NGN",
          },
          update: {},
        });
        assertRecord(
          product,
          {
            name,
            sku,
            type: "STOCKED",
            categoryId: category.id,
            baseUnitId: unit.id,
            trackInventory: true,
            defaultSalePrice: "1000.0000",
            saleCurrency: "NGN",
            status: "ACTIVE",
          },
          sku,
        );
        products.push(product);
      }

      const customers = [];
      for (const name of CUSTOMER_NAMES) {
        const nameNormalized = name.toLowerCase();
        const matches = await tx.customer.findMany({
          where: { organizationId: org.id, nameNormalized },
        });
        if (matches.length > 1)
          throw new Error(
            `Duplicate synthetic customer ${name}; reset is required`,
          );
        const customer = matches[0]
          ? matches[0]
          : await tx.customer.create({
              data: {
                organizationId: org.id,
                name,
                nameNormalized,
                type: "BUSINESS",
              },
            });
        assertRecord(
          customer,
          { name, nameNormalized, type: "BUSINESS", status: "ACTIVE" },
          name,
        );
        customers.push(customer);
      }
      return {
        organization: org,
        membership,
        branches,
        warehouses,
        unit,
        category,
        products,
        customers,
      };
    },
    { isolationLevel: "Serializable", timeout: 120_000 },
  );
}

function makeOrderBatch(start, count, masterData, random) {
  const orders = [];
  const lines = [];
  const baseTime = Date.UTC(2025, 0, 1);
  for (
    let index = start;
    index < Math.min(start + count, EXPECTED_COUNT + 1);
    index += 1
  ) {
    const id = stableUuid(`order:${index}`);
    const customer =
      masterData.customers[Math.floor(random() * masterData.customers.length)];
    const warehouse =
      masterData.warehouses[(index - 1) % masterData.warehouses.length];
    const product =
      masterData.products[Math.floor(random() * masterData.products.length)];
    const quantity = 1 + Math.floor(random() * 25);
    const unitCents = 50_000 + Math.floor(random() * 950_000);
    const lineTotalCents = BigInt(quantity) * BigInt(unitCents);
    const createdAt = new Date(baseTime + Math.floor((index - 1) / 25) * 1000);
    const orderDate = new Date(
      Date.UTC(2025, 0, 1) + ((index - 1) % 365) * 86_400_000,
    );
    const number = `PD-${String(index).padStart(6, "0")}`;
    const total = moneyFromCents(lineTotalCents);
    orders.push({
      id,
      organizationId: masterData.organization.id,
      customerId: customer.id,
      warehouseId: warehouse.id,
      number,
      status: "DRAFT",
      orderDate,
      currency: "NGN",
      subtotal: total,
      total,
      createdByUserId: masterData.membership.userId,
      createdAt,
      updatedAt: createdAt,
    });
    lines.push({
      id: stableUuid(`line:${index}`),
      organizationId: masterData.organization.id,
      salesOrderId: id,
      productId: product.id,
      unitId: masterData.unit.id,
      productName: product.name,
      sku: product.sku,
      unitCode: masterData.unit.code,
      orderedQuantity: String(quantity),
      baseQuantity: String(quantity),
      unitPrice: moneyFromCents(unitCents),
      lineTotal: total,
      createdAt,
    });
  }
  return { orders, lines };
}

async function cancelExpectedOrders(prisma, masterData) {
  const { SalesOrdersService } =
    await import("../../apps/api/dist/sales/sales-orders.service.js");
  const { InventoryPostingService } =
    await import("../../apps/api/dist/inventory/inventory-posting.service.js");
  const salesOrders = new SalesOrdersService(
    prisma,
    new InventoryPostingService(prisma),
  );
  const context = {
    organizationId: masterData.organization.id,
    userId: masterData.membership.userId,
    membershipId: masterData.membership.id,
    role: masterData.membership.role,
  };
  for (let start = 20; start <= EXPECTED_COUNT; start += 200) {
    const indexes = Array.from(
      { length: Math.min(200, EXPECTED_COUNT - start + 1) },
      (_, offset) => start + offset,
    ).filter((index) => index % 20 === 0);
    const ids = indexes.map((index) => stableUuid(`order:${index}`));
    const rows = await prisma.salesOrder.findMany({
      where: {
        organizationId: masterData.organization.id,
        id: { in: ids },
      },
      select: { id: true, status: true },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    const pending = [];
    for (const index of indexes) {
      const id = stableUuid(`order:${index}`);
      const row = byId.get(id);
      if (!row) throw new Error(`Missing expected synthetic order ${index}`);
      if (row.status === "CANCELLED") continue;
      if (row.status !== "DRAFT")
        throw new Error(
          `Order ${index} progressed beyond draft; refusing to reseed`,
        );
      pending.push(index);
    }
    for (let offset = 0; offset < pending.length; offset += 10)
      await Promise.all(
        pending
          .slice(offset, offset + 10)
          .map((index) =>
            salesOrders.cancel(
              context,
              masterData.membership.userId,
              stableUuid(`order:${index}`),
              `project-dawn-seed-cancel-PD-${String(index).padStart(6, "0")}`,
            ),
          ),
      );
    process.stdout.write(
      `Resumed cancellation checks through order ${Math.max(...indexes)}\n`,
    );
  }
}

async function main() {
  const databaseUrl = assertSafeTarget();
  const action = process.argv.includes("--verify")
    ? "verify"
    : process.argv.includes("--reset-synthetic-only")
      ? "reset"
      : "seed";
  if (action === "seed")
    requireConfirmation("--confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY");
  if (action === "reset")
    requireConfirmation("--confirm-reset-project-dawn-synthetic-orders");

  const { PrismaService } =
    await import("../../apps/api/dist/database/prisma.service.js");
  const prisma = new PrismaService();
  await prisma.$connect();
  let releaseLock;
  try {
    const identity = await prisma.$queryRaw`
      SELECT current_database() AS database, current_schema() AS schema
    `;
    if (
      identity[0]?.database !== PROJECT_DAWN_DATABASE ||
      identity[0]?.schema !== "public"
    )
      throw new Error(
        "Connected PostgreSQL identity did not match the required isolated Project Dawn target",
      );

    if (action === "verify") {
      const organization = await prisma.organization.findUnique({
        where: { slug: PROJECT_DAWN_ORG_SLUG },
      });
      if (!organization)
        throw new Error("Synthetic organization is not initialized");
      const [salesOrders, salesOrderLines] = await Promise.all([
        prisma.salesOrder.count({ where: { organizationId: organization.id } }),
        prisma.salesOrderLine.count({
          where: { organizationId: organization.id },
        }),
      ]);
      process.stdout.write(
        JSON.stringify({
          database: identity[0].database,
          schema: identity[0].schema,
          organization: organization.slug,
          salesOrders,
          salesOrderLines,
          expected: EXPECTED_COUNT,
        }) + "\n",
      );
      if (salesOrders !== EXPECTED_COUNT || salesOrderLines !== EXPECTED_COUNT)
        process.exitCode = 1;
      return;
    }

    releaseLock = await acquireProjectDawnLock(databaseUrl);
    if (action === "reset") {
      const result = await resetSyntheticOrganization(prisma);
      process.stdout.write(
        `Deleted ${result.deleted} draft/cancelled orders from ${result.organization}; organization and master data retained.\n`,
      );
      return;
    }

    const ownerEmail =
      process.env.PROJECT_DAWN_OWNER_EMAIL?.trim().toLowerCase();
    if (!ownerEmail)
      throw new Error(
        "Set PROJECT_DAWN_OWNER_EMAIL to an active user already registered in this dedicated database",
      );
    const owner = await prisma.user.findFirst({
      where: { emailNormalized: ownerEmail, status: "ACTIVE" },
      select: { id: true },
    });
    if (!owner)
      throw new Error(
        "PROJECT_DAWN_OWNER_EMAIL must identify an active registered user in the isolated database",
      );

    const masterData = await ensureMasterData(prisma, owner);
    const random = rng(SEED);
    for (let start = 1; start <= EXPECTED_COUNT; start += 500) {
      const { orders, lines } = makeOrderBatch(start, 500, masterData, random);
      await insertOrResumeSyntheticBatch(prisma, orders, lines);
      process.stdout.write(
        `Ensured synthetic sales orders ${start}-${start + orders.length - 1} (existing rows verified; no duplicates added)\n`,
      );
    }

    await cancelExpectedOrders(prisma, masterData);
    const [salesOrders, salesOrderLines, statuses] = await Promise.all([
      prisma.salesOrder.count({
        where: { organizationId: masterData.organization.id },
      }),
      prisma.salesOrderLine.count({
        where: { organizationId: masterData.organization.id },
      }),
      prisma.salesOrder.groupBy({
        by: ["status"],
        where: { organizationId: masterData.organization.id },
        _count: { _all: true },
      }),
    ]);
    const statusCounts = Object.fromEntries(
      statuses.map((row) => [row.status, row._count._all]),
    );
    if (
      salesOrders !== EXPECTED_COUNT ||
      salesOrderLines !== EXPECTED_COUNT ||
      statusCounts.DRAFT !== EXPECTED_COUNT - EXPECTED_COUNT / 20 ||
      statusCounts.CANCELLED !== EXPECTED_COUNT / 20
    )
      throw new Error("Final synthetic dataset count/status validation failed");
    process.stdout.write(
      JSON.stringify({
        database: identity[0].database,
        schema: identity[0].schema,
        organization: PROJECT_DAWN_ORG_SLUG,
        organizationId: masterData.organization.id,
        salesOrders,
        salesOrderLines,
        statuses: statusCounts,
        repeatedCreatedAt: true,
        seed: SEED,
      }) + "\n",
    );
  } finally {
    if (releaseLock) await releaseLock();
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(
    `Project Dawn generator stopped safely: ${error.message}\n`,
  );
  process.exitCode = 1;
});
