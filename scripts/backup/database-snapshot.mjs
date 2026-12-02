import { isDeepStrictEqual } from "node:util";

const TABLES = [
  "organizations",
  "users",
  "memberships",
  "branches",
  "warehouses",
  "membership_warehouse_grants",
  "categories",
  "units",
  "products",
  "suppliers",
  "customers",
  "purchase_orders",
  "goods_receipts",
  "stock_transfers",
  "sales_orders",
  "inventory_reservations",
  "stock_movements",
  "inventory_balances",
  "invoices",
  "customer_payments",
  "payment_reversals",
  "audit_events",
  "report_exports",
];

export async function collectDatabaseSnapshot(queryable) {
  const tableCounts = {};
  for (const table of TABLES) {
    const result = await queryable.query(
      `SELECT COUNT(*)::text AS count FROM public."${table}"`,
    );
    tableCounts[table] = result.rows[0].count;
  }
  const inventory = await queryable.query(`
    SELECT COALESCE(cost_currency, 'UNKNOWN') AS currency,
           COUNT(*)::text AS balances,
           COALESCE(SUM(on_hand), 0)::text AS on_hand,
           COALESCE(SUM(reserved), 0)::text AS reserved,
           COALESCE(SUM(in_transit), 0)::text AS in_transit,
           COALESCE(SUM(on_hand * COALESCE(average_cost, 0)), 0)::text AS inventory_value
      FROM public.inventory_balances
     GROUP BY COALESCE(cost_currency, 'UNKNOWN')
     ORDER BY currency
  `);
  const invoices = await queryable.query(`
    SELECT currency, status, COUNT(*)::text AS count,
           COALESCE(SUM(total_amount), 0)::text AS total_amount
      FROM public.invoices GROUP BY currency, status ORDER BY currency, status
  `);
  const payments = await queryable.query(`
    SELECT p.currency, COUNT(*)::text AS count,
           COALESCE(SUM(p.amount), 0)::text AS recorded_amount,
           COALESCE(SUM(p.amount - COALESCE(r.amount, 0)), 0)::text AS effective_amount
      FROM public.customer_payments p
      LEFT JOIN public.payment_reversals r
        ON r.organization_id = p.organization_id AND r.payment_id = p.id
     GROUP BY p.currency ORDER BY p.currency
  `);
  const movements = await queryable.query(`
    SELECT movement_type, COUNT(*)::text AS count,
           COALESCE(SUM(quantity_delta), 0)::text AS quantity_delta,
           COALESCE(SUM(ABS(quantity_delta)), 0)::text AS absolute_quantity
      FROM public.stock_movements GROUP BY movement_type ORDER BY movement_type
  `);
  return {
    version: 1,
    tableCounts,
    inventory: inventory.rows,
    invoices: invoices.rows,
    payments: payments.rows,
    movements: movements.rows,
  };
}

export function compareDatabaseSnapshots(expected, actual) {
  const keys = [
    "tableCounts",
    "inventory",
    "invoices",
    "payments",
    "movements",
  ];
  const differences = keys.filter(
    (key) => !isDeepStrictEqual(expected?.[key], actual?.[key]),
  );
  return { matches: differences.length === 0, differences };
}

export { TABLES as BACKUP_SNAPSHOT_TABLES };
