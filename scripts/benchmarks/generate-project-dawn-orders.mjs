import { createHash } from "node:crypto";
import "dotenv/config";

const EXPECTED_DATABASE = "inventory_project_dawn";
const EXPECTED_ORG_SLUG = "project-dawn-synthetic";
const EXPECTED_COUNT = 50_000;
const SEED = 0x50524f4a;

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
  if (decodeURIComponent(url.pathname.slice(1)) !== EXPECTED_DATABASE)
    throw new Error(
      `DATABASE_URL must target the dedicated ${EXPECTED_DATABASE} database`,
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

function chunks(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size)
    result.push(values.slice(index, index + size));
  return result;
}

async function main() {
  assertSafeTarget();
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
  try {
    const identity =
      await prisma.$queryRaw`SELECT current_database() AS database, current_schema() AS schema`;
    if (
      identity[0]?.database !== EXPECTED_DATABASE ||
      identity[0]?.schema !== "public"
    )
      throw new Error(
        "Connected PostgreSQL identity did not match the required isolated Project Dawn target",
      );
    const organization = await prisma.organization.findUnique({
      where: { slug: EXPECTED_ORG_SLUG },
    });
    if (action === "verify") {
      if (!organization)
        throw new Error("Synthetic organization is not initialized");
      const count = await prisma.salesOrder.count({
        where: { organizationId: organization.id },
      });
      process.stdout.write(
        JSON.stringify({
          database: identity[0].database,
          schema: identity[0].schema,
          organization: organization.slug,
          salesOrders: count,
          expected: EXPECTED_COUNT,
        }) + "\n",
      );
      if (count !== EXPECTED_COUNT) process.exitCode = 1;
      return;
    }
    if (action === "reset") {
      if (!organization)
        throw new Error(
          "Synthetic organization does not exist; nothing to reset",
        );
      const unsafe = await prisma.salesOrder.findFirst({
        where: {
          organizationId: organization.id,
          OR: [
            { status: { notIn: ["DRAFT", "CANCELLED"] } },
            { reservations: { some: {} } },
            { invoices: { some: {} } },
            { picks: { some: {} } },
            { fulfillments: { some: {} } },
          ],
        },
        select: { id: true },
      });
      if (unsafe)
        throw new Error(
          "Reset refused: synthetic orders have progressed beyond draft; no records were deleted",
        );
      await prisma.auditEvent.deleteMany({
        where: { organizationId: organization.id, entityType: "SALES_ORDER" },
      });
      await prisma.outboxEvent.deleteMany({
        where: {
          organizationId: organization.id,
          aggregateType: "SALES_ORDER",
        },
      });
      await prisma.idempotencyRecord.deleteMany({
        where: { organizationId: organization.id, resultType: "SALES_ORDER" },
      });
      const deleted = await prisma.salesOrder.deleteMany({
        where: { organizationId: organization.id },
      });
      process.stdout.write(
        `Deleted ${deleted.count} draft orders from ${EXPECTED_ORG_SLUG}; organization and master data retained.\n`,
      );
      return;
    }
    if (organization)
      throw new Error(
        "Synthetic organization already exists. Use --verify or the scoped reset command; seed never overwrites existing data.",
      );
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

    const random = rng(SEED);
    const org = await prisma.organization.create({
      data: { name: "Project Dawn Synthetic", slug: EXPECTED_ORG_SLUG },
    });
    await prisma.membership.create({
      data: {
        organizationId: org.id,
        userId: owner.id,
        role: "OWNER",
        status: "ACTIVE",
      },
    });
    const branchRows = await Promise.all(
      ["North", "Central", "South"].map((name) =>
        prisma.branch.create({
          data: { organizationId: org.id, name: `Synthetic ${name} Branch` },
        }),
      ),
    );
    const warehouses = await Promise.all(
      branchRows.map((branch, index) =>
        prisma.warehouse.create({
          data: {
            organizationId: org.id,
            branchId: branch.id,
            name: `Synthetic Warehouse ${index + 1}`,
            code: `PD-WH-${index + 1}`,
          },
        }),
      ),
    );
    const unit = await prisma.unit.create({
      data: {
        organizationId: org.id,
        code: "PCS",
        name: "Pieces",
        precision: 0,
      },
    });
    const category = await prisma.category.create({
      data: { organizationId: org.id, name: "Synthetic Goods" },
    });
    const products = [];
    for (let index = 1; index <= 20; index += 1)
      products.push(
        await prisma.product.create({
          data: {
            organizationId: org.id,
            name: `Synthetic Product ${String(index).padStart(2, "0")}`,
            sku: `PD-SKU-${String(index).padStart(3, "0")}`,
            skuNormalized: `PD-SKU-${String(index).padStart(3, "0")}`,
            type: "STOCKED",
            categoryId: category.id,
            baseUnitId: unit.id,
            trackInventory: true,
            defaultSalePrice: "1000.0000",
            saleCurrency: "NGN",
          },
        }),
      );
    const customers = [];
    for (let index = 1; index <= 100; index += 1) {
      const name = `Synthetic Customer ${String(index).padStart(3, "0")}`;
      customers.push(
        await prisma.customer.create({
          data: {
            organizationId: org.id,
            name,
            nameNormalized: name.toLowerCase(),
            type: "BUSINESS",
          },
        }),
      );
    }
    const baseTime = Date.UTC(2025, 0, 1);
    for (let start = 1; start <= EXPECTED_COUNT; start += 500) {
      const orderBatch = [];
      const lineBatch = [];
      for (
        let index = start;
        index < Math.min(start + 500, EXPECTED_COUNT + 1);
        index += 1
      ) {
        const id = stableUuid(`order:${index}`);
        const customer = customers[Math.floor(random() * customers.length)];
        const warehouse = warehouses[(index - 1) % warehouses.length];
        const product = products[Math.floor(random() * products.length)];
        const quantity = 1 + Math.floor(random() * 25);
        const unitCents = 50_000 + Math.floor(random() * 950_000);
        const subtotal = (BigInt(quantity) * BigInt(unitCents)).toString();
        const money = `${subtotal.slice(0, -2)}.${subtotal.slice(-2).padStart(2, "0")}00`;
        const createdAt = new Date(
          baseTime + Math.floor((index - 1) / 25) * 1000,
        );
        const orderDate = new Date(
          Date.UTC(2025, 0, 1) + ((index - 1) % 365) * 86_400_000,
        );
        orderBatch.push({
          id,
          organizationId: org.id,
          customerId: customer.id,
          warehouseId: warehouse.id,
          number: `PD-${String(index).padStart(6, "0")}`,
          status: "DRAFT",
          orderDate,
          currency: "NGN",
          subtotal: money,
          total: money,
          createdByUserId: owner.id,
          createdAt,
          updatedAt: createdAt,
        });
        lineBatch.push({
          id: stableUuid(`line:${index}`),
          organizationId: org.id,
          salesOrderId: id,
          productId: product.id,
          unitId: unit.id,
          productName: product.name,
          sku: product.sku,
          unitCode: unit.code,
          orderedQuantity: String(quantity),
          baseQuantity: String(quantity),
          unitPrice: `${Math.floor(unitCents / 100)}.${String(unitCents % 100).padStart(2, "0")}00`,
          lineTotal: money,
          createdAt,
        });
      }
      await prisma.$transaction(async (tx) => {
        await tx.salesOrder.createMany({ data: orderBatch });
        await tx.salesOrderLine.createMany({ data: lineBatch });
      });
      process.stdout.write(
        `Inserted synthetic sales orders ${start}-${start + orderBatch.length - 1}\n`,
      );
    }
    const count = await prisma.salesOrder.count({
      where: { organizationId: org.id },
    });
    if (count !== EXPECTED_COUNT)
      throw new Error(
        `Post-seed count mismatch: expected ${EXPECTED_COUNT}, found ${count}`,
      );
    const { SalesOrdersService } =
      await import("../../apps/api/dist/sales/sales-orders.service.js");
    const { InventoryPostingService } =
      await import("../../apps/api/dist/inventory/inventory-posting.service.js");
    const salesOrders = new SalesOrdersService(
      prisma,
      new InventoryPostingService(prisma),
    );
    const membership = await prisma.membership.findUnique({
      where: {
        organizationId_userId: { organizationId: org.id, userId: owner.id },
      },
    });
    const context = {
      organizationId: org.id,
      userId: owner.id,
      membershipId: membership.id,
      role: membership.role,
    };
    const cancelled = Array.from(
      { length: EXPECTED_COUNT / 20 },
      (_, index) => (index + 1) * 20,
    );
    for (const batch of chunks(cancelled, 10)) {
      await Promise.all(
        batch.map((orderNumber) =>
          salesOrders.cancel(
            context,
            owner.id,
            stableUuid(`order:${orderNumber}`),
            `project-dawn-seed-cancel-PD-${String(orderNumber).padStart(6, "0")}`,
          ),
        ),
      );
    }
    const statuses = await prisma.salesOrder.groupBy({
      by: ["status"],
      where: { organizationId: org.id },
      _count: { _all: true },
    });
    process.stdout.write(
      JSON.stringify({
        database: identity[0].database,
        schema: identity[0].schema,
        organization: EXPECTED_ORG_SLUG,
        organizationId: org.id,
        salesOrders: count,
        lines: count,
        statuses: Object.fromEntries(
          statuses.map((row) => [row.status, row._count._all]),
        ),
        repeatedCreatedAt: true,
        seed: SEED,
      }) + "\n",
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(
    `Project Dawn generator stopped safely: ${error.message}\n`,
  );
  process.exitCode = 1;
});
