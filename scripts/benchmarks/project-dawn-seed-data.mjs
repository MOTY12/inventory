import { createHash } from "node:crypto";
import { Client as PgClient } from "pg";

export const PROJECT_DAWN_DATABASE = "inventory_project_dawn";
export const PROJECT_DAWN_ORG_SLUG = "project-dawn-synthetic";
export const PROJECT_DAWN_ORG_NAME = "Project Dawn Synthetic";
export const PROJECT_DAWN_ORDER_COUNT = 50_000;

function canonicalDecimal(value) {
  let text;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    text = String(value);
  } else if (typeof value === "string") text = value;
  else if (value && typeof value.toString === "function")
    text = value.toString();
  else return null;

  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const integer = match[2].replace(/^0+(?=\d)/, "");
  const fraction = (match[3] ?? "").replace(/0+$/, "");
  const isZero = integer === "0" && fraction === "";
  const sign = !isZero && match[1] === "-" ? "-" : "";
  return `${sign}${integer}${fraction ? `.${fraction}` : ""}`;
}

export function assertSyntheticMasterRecord(
  actual,
  expected,
  label,
  decimalFields = [],
) {
  for (const [field, expectedValue] of Object.entries(expected)) {
    const actualValue = actual[field];
    let matches;
    if (decimalFields.includes(field)) {
      const actualDecimal = canonicalDecimal(actualValue);
      const expectedDecimal = canonicalDecimal(expectedValue);
      matches =
        actualDecimal !== null &&
        expectedDecimal !== null &&
        actualDecimal === expectedDecimal;
    } else {
      matches =
        typeof actualValue === typeof expectedValue &&
        actualValue === expectedValue;
    }
    if (!matches)
      throw new Error(
        `Synthetic master data mismatch at ${label}.${field}; refusing to overwrite existing data`,
      );
  }
}

export async function resolveSyntheticUnit(tx, organizationId) {
  const pieces = await tx.unit.upsert({
    where: { organizationId_code: { organizationId, code: "PCS" } },
    create: { organizationId, code: "PCS", name: "Pieces", precision: 0 },
    update: {},
  });
  try {
    assertSyntheticMasterRecord(
      pieces,
      { name: "Pieces", precision: 0, status: "ACTIVE" },
      "PCS",
    );
    return { unit: pieces, skuPrefix: "PD-SKU" };
  } catch {
    const dedicated = await tx.unit.upsert({
      where: { organizationId_code: { organizationId, code: "PD-PCS" } },
      create: {
        organizationId,
        code: "PD-PCS",
        name: "Project Dawn Pieces",
        precision: 0,
      },
      update: {},
    });
    assertSyntheticMasterRecord(
      dedicated,
      {
        name: "Project Dawn Pieces",
        precision: 0,
        status: "ACTIVE",
      },
      "PD-PCS",
    );
    return { unit: dedicated, skuPrefix: "PD-SAFE-SKU" };
  }
}

export async function acquireProjectDawnLock(databaseUrl, Client = PgClient) {
  const url = new URL(databaseUrl);
  url.searchParams.delete("schema");
  const client = new Client({
    connectionString: url.toString(),
    connectionTimeoutMillis: 5_000,
  });
  await client.connect();
  const hash = createHash("sha256")
    .update(`inventory-project-dawn-generator:${PROJECT_DAWN_ORG_SLUG}`)
    .digest();
  const key = [hash.readInt32BE(0), hash.readInt32BE(4)];
  try {
    const result = await client.query(
      "SELECT pg_try_advisory_lock($1, $2) AS acquired",
      key,
    );
    if (!result.rows[0]?.acquired)
      throw new Error("Another Project Dawn seed/reset is already running");
    return async () => {
      try {
        await client.query("SELECT pg_advisory_unlock($1, $2)", key);
      } finally {
        await client.end();
      }
    };
  } catch (error) {
    await client.end().catch(() => {});
    throw error;
  }
}

function decimal(value) {
  const text = String(value);
  if (!text.includes(".")) return text;
  return text.replace(/0+$/, "").replace(/\.$/, "");
}

function iso(value) {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function assertSame(actual, expected, label) {
  if (actual !== expected)
    throw new Error(
      `Synthetic data mismatch in ${label}; reset refused to overwrite it`,
    );
}

export function validateSyntheticOrderBatch(
  expectedOrders,
  storedOrders,
  expectedLines,
  storedLines,
) {
  const orders = new Map(storedOrders.map((row) => [row.id, row]));
  const lines = new Map(storedLines.map((row) => [row.id, row]));
  if (
    orders.size !== expectedOrders.length ||
    lines.size !== expectedLines.length
  )
    throw new Error(
      "Synthetic order batch is incomplete; rerun seed to resume it",
    );

  for (const expected of expectedOrders) {
    const actual = orders.get(expected.id);
    if (!actual) throw new Error(`Missing synthetic order ${expected.number}`);
    const cancelledOrder = Number(expected.number.slice(-6)) % 20 === 0;
    if (
      actual.status !== "DRAFT" &&
      !(cancelledOrder && actual.status === "CANCELLED")
    )
      throw new Error(
        `Synthetic order ${expected.number} has an unsupported status`,
      );
    for (const field of [
      "organizationId",
      "customerId",
      "warehouseId",
      "number",
      "currency",
      "createdByUserId",
    ])
      assertSame(actual[field], expected[field], `${expected.number}.${field}`);
    assertSame(
      iso(actual.orderDate).slice(0, 10),
      iso(expected.orderDate).slice(0, 10),
      `${expected.number}.orderDate`,
    );
    assertSame(
      decimal(actual.subtotal),
      decimal(expected.subtotal),
      `${expected.number}.subtotal`,
    );
    assertSame(
      decimal(actual.total),
      decimal(expected.total),
      `${expected.number}.total`,
    );
    assertSame(
      iso(actual.createdAt),
      iso(expected.createdAt),
      `${expected.number}.createdAt`,
    );

    const expectedLine = expectedLines.find(
      (line) => line.salesOrderId === expected.id,
    );
    const actualLine = lines.get(expectedLine.id);
    if (!actualLine)
      throw new Error(
        `Missing synthetic line for ${expected.number}; rerun seed to resume it`,
      );
    for (const field of [
      "organizationId",
      "salesOrderId",
      "productId",
      "unitId",
      "productName",
      "sku",
      "unitCode",
    ])
      assertSame(
        actualLine[field],
        expectedLine[field],
        `${expected.number}.line.${field}`,
      );
    for (const field of [
      "orderedQuantity",
      "baseQuantity",
      "unitPrice",
      "lineTotal",
    ])
      assertSame(
        decimal(actualLine[field]),
        decimal(expectedLine[field]),
        `${expected.number}.line.${field}`,
      );
  }
}

export async function insertOrResumeSyntheticBatch(prisma, orders, lines) {
  await prisma.$transaction(async (tx) => {
    await tx.salesOrder.createMany({ data: orders, skipDuplicates: true });
    await tx.salesOrderLine.createMany({ data: lines, skipDuplicates: true });
    const ids = orders.map(({ id }) => id);
    const lineIds = lines.map(({ id }) => id);
    const [storedOrders, storedLines] = await Promise.all([
      tx.salesOrder.findMany({
        where: { id: { in: ids }, organizationId: orders[0].organizationId },
      }),
      tx.salesOrderLine.findMany({
        where: {
          id: { in: lineIds },
          organizationId: orders[0].organizationId,
        },
      }),
    ]);
    validateSyntheticOrderBatch(orders, storedOrders, lines, storedLines);
  });
}

export async function resetSyntheticOrganization(prisma) {
  return prisma.$transaction(
    async (tx) => {
      const organization = await tx.organization.findUnique({
        where: { slug: PROJECT_DAWN_ORG_SLUG },
      });
      if (!organization)
        return { deleted: 0, organization: PROJECT_DAWN_ORG_SLUG };
      if (organization.name !== PROJECT_DAWN_ORG_NAME)
        throw new Error(
          "Reset refused: reserved synthetic organization identity does not match",
        );

      await tx.$queryRaw`SELECT id FROM sales_orders WHERE organization_id = ${organization.id}::uuid FOR UPDATE`;
      const unsafe = await tx.salesOrder.findFirst({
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

      await tx.auditEvent.deleteMany({
        where: { organizationId: organization.id, entityType: "SALES_ORDER" },
      });
      await tx.outboxEvent.deleteMany({
        where: {
          organizationId: organization.id,
          aggregateType: "SALES_ORDER",
        },
      });
      await tx.idempotencyRecord.deleteMany({
        where: { organizationId: organization.id, resultType: "SALES_ORDER" },
      });
      const deleted = await tx.salesOrder.deleteMany({
        where: { organizationId: organization.id },
      });
      return { deleted: deleted.count, organization: PROJECT_DAWN_ORG_SLUG };
    },
    { isolationLevel: "Serializable", timeout: 120_000 },
  );
}
