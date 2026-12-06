# Inventory reconciliation investigation

## Existing architecture

Inventory is implemented inside the NestJS modular monolith and Prisma/PostgreSQL persistence layer. `StockMovement` is the immutable quantity ledger; `InventoryBalance` is the warehouse/product projection (`onHand`, `reserved`, `inTransit`, weighted-average cost and version). The primary uniqueness key for a projection is `(organization_id, warehouse_id, product_id)`. `InventoryReservation` and its history represent confirmed-order allocations; transfer dispatch/receipt rows represent transit; source document line tables link receipts, transfers, fulfillment and adjustments to their movement IDs.

Relevant implementation paths:

- `apps/api/src/inventory/inventory-posting.service.ts`: decimal/direction validation, organization scope, idempotency payload hash, projection upsert and `SELECT ... FOR UPDATE`, availability/reservation floor checks, append-only movement, projection update, audit/outbox and idempotency completion in the same transaction.
- `apps/api/src/inventory/inventory-read.service.ts`: balance and movement listing; `reconcile()` currently compares `InventoryBalance.onHand` with `SUM(StockMovement.quantityDelta)` for one tenant warehouse. It does not reconcile `reserved` or `inTransit`.
- `apps/api/src/inventory/adjustments.service.ts`: count snapshot, reason/audit, stale-snapshot prevention, and posting through the inventory posting service.
- `apps/api/src/inventory/transfers.service.ts`: stable balance-lock ordering for dispatch/receipt, source/destination projection changes, and linked transfer movement records.
- `apps/api/src/sales/sales-orders.service.ts`: reservation creation/release/consumption, picking and fulfillment. Fulfillment calls the inventory posting service inside its transaction.
- `apps/web/src/app/inventory/page.tsx`: warehouse inventory UI with count, balance and movement tabs; it does not currently call the reconciliation endpoint. `apps/web/src/app/transfers/` contains transfer UI, while report stock movements live under `apps/web/src/features/reports/reports-page.tsx`.
- `apps/api/prisma/schema.prisma`: `StockMovement`, `InventoryBalance`, `InventoryReservation`, `StockAdjustment`, transfer/receipt/fulfillment source rows, composite organization foreign keys, unique keys and indexes.
- `apps/api/test/inventory.postgres.integration.test.mjs`: opt-in isolated-schema PostgreSQL acceptance for product/receipt/import, reservations and races, purchasing, adjustments, transaction rollback, transfers and report reconciliation. It creates a random schema, applies migrations into that schema, and drops only that schema on cleanup.

The API exposes `GET /api/v1/organizations/current/inventory/warehouses/:warehouseId/reconciliation` behind authenticated tenant and warehouse scope, but it returns on-hand-versus-ledger results only. No frontend reconciliation screen or expanded reserved/transit view exists yet. The quantity invariants follow `docs/architecture/inventory-semantics.md`: on-hand equals signed movement sum; reserved equals outstanding reservation quantities; available is on-hand minus reserved and cannot be negative; in-transit equals dispatch less accepted receipt by source warehouse/product. Posted corrections are append-only.

## Investigation scenario

The new nested PostgreSQL test `stock reconciliation investigation: concurrent receipts, reservations, transfers, and count correction` uses only synthetic rows in the test's random schema. It creates two products and two warehouses; opens stock; repeats a receipt command with the same idempotency key; posts two concurrent receipts to the same product/balance; confirms an order, reserves stock, picks and partially fulfills it; dispatches and receives a transfer; posts an adjustment and a second count correction; then compares exact PostgreSQL Decimal totals for on-hand/ledger, reserved/reservation-open, and in-transit/dispatch-minus-receipts. It also rejects negative stock, negative reservations, available below zero and negative transit.

Existing sibling tests in the same isolated suite also cover competing final-stock reservations, transfer dispatch/receipt races, adjustment posting races, replay, conflicting payloads and injected outbox rollback. No defect was presumed.

## Finding and fix

The first execution reproduced a genuine concurrency failure, not a ledger mismatch. Two standalone `postWarehouseMovement` commands contended on one balance row. The method started a `SERIALIZABLE` transaction, then performed a raw `SELECT ... FOR UPDATE`. PostgreSQL raised SQLSTATE `40001` (“could not serialize access due to concurrent update”) on the locking query; Prisma exposed it as a raw-query failure, while the retry handler only recognized Prisma `P2034`. The request therefore failed despite a row lock and an idempotent command.

The standalone posting transaction now uses `READ COMMITTED`: each command obtains the explicit balance row lock before reading availability, cost and adjustment snapshot, so the waiting writer sees the committed projection after acquiring that lock. All movement/projection/audit/outbox/idempotency writes remain in one transaction. Workflows that pass an outer transaction retain that caller's isolation level. The isolated PostgreSQL suite passed **14/14** after this targeted change, including the new scenario and existing reservation/transfer races. The test did not observe an on-hand, reservation or in-transit mismatch. The first failing run created only its own temporary schema and the test's `finally` block removed it.

## Reproduction and diagnostics

Run the real PostgreSQL integration only against a development/test database. It creates and drops a uniquely named schema, applies migrations into it and inserts synthetic fixtures:

```sh
npm run build --workspace=@inventory/api
RUN_POSTGRES_INTEGRATION=1 node --test apps/api/test/inventory.postgres.integration.test.mjs
```

For read-only investigation on a synthetic development organization, first get its organization UUID from that test run or a purpose-built fixture. The SQL diagnostics take the organization UUID as a psql variable and report only mismatches/invalid references:

```sh
psql "$PGURL_WITH_SCHEMA_REMOVED" \
  -v organization_id="$SYNTHETIC_ORGANIZATION_ID" \
  -f scripts/inventory/reconcile-diagnostics.sql
```

The SQL runs in a read-only transaction. It checks projection versus ledger, reservation open quantity, in-transit quantity, negative balances, reservation floors, posted receipt/adjustment/fulfillment/transfer references, orphan or over-quantity reversal links, and non-completed idempotency records. Do not point the scenario at production or a real customer tenant. The query intentionally does not assert that records are corrupt merely because an expected scope is empty.

## Remaining limits and decisions

- Stock movement enum/schema includes a `REVERSAL` type and optional `reversalOfId`, but the current public posting DTO/service does not support a linked inventory-movement reversal command. The scenario uses a second physical-count adjustment to correct a prior count; it does not describe that as a formal reversal. A true reversal workflow needs domain acceptance rules for partial/full reversal, reservation interaction, and availability policy before implementation.
- The current reconciliation API remains on-hand-only; expanded reservation/transit diagnostics are SQL investigation tooling, not a new API contract.
- No realistic large-tenant EXPLAIN ANALYZE or load benchmark was run. The two-product synthetic test validates consistency and concurrency behavior, not performance at pilot scale.
- Separate services/queue processing do not mutate the stock ledger asynchronously today; document posting is synchronous and emits outbox events in the same transaction. No stale inventory cache was found in the traced balance query path.
