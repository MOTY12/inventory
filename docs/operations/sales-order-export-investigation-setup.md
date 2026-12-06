# Project Dawn sales-order export preparation

## Purpose and status

This guide prepares a local-only synthetic workflow for investigating large sales-order exports. The export uses the existing `SalesOrder` model and does not modify inventory balances, stock movements, invoices, or customer organizations. The baseline deliberately uses deterministic `createdAt DESC, id DESC` ordering with OFFSET/LIMIT so the later investigation can examine behavior under concurrent writes. It does not implement keyset pagination or an export-wide database snapshot.

**Preparation verification status:** implementation is present in source, but the migration, PostgreSQL integration, 50,000-order seed, CSV run, and benchmark have not been executed in this checkpoint. Do not treat this guide as evidence of a successful run. The seeder requires the explicit `--confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY` argument and refuses non-local hosts or any database other than `inventory_project_dawn`.

## Architecture

- NestJS routes live under `/api/v1/organizations/current/sales/order-exports`.
- `SalesOrderExportsService` derives organization context from the active authenticated membership, stores filters and the authorized warehouse scope, and creates an idempotent job record.
- BullMQ dispatches the job. `SalesOrderExportProcessor` fetches one bounded sales-order page at a time and streams CSV to a temporary file before private object storage upload.
- Each batch emits a structured log with export ID, batch number, returned count, elapsed query time, first/last order IDs, and cumulative count.
- Downloads are streamed through the authenticated API. The API rechecks the requester's current membership and the downloader's current warehouse scope.
- Existing inventory/reporting export code remains a separate workflow. The new job table uses the shared export status enum and existing CSV serializer/storage conventions.

The export's OFFSET pages are separate queries. Sorting is deterministic for an unchanged set, but the job does not promise a common PostgreSQL snapshot. Inserts, edits, and deletes concurrent with the export are intentionally left as an investigation scenario.

## Synthetic finance CSV contract, version 1

One row represents one sales order. The ordered header is:

1. `Order ID` — UUID text.
2. `Order Number` — string (`varchar(40)`).
3. `Customer ID` — UUID text.
4. `Customer Name` — string (`varchar(180)`), read when each page is fetched.
5. `Warehouse ID` — UUID text.
6. `Warehouse Name` — string (`varchar(160)`), read when each page is fetched.
7. `Order Status` — `SalesOrderStatus` enum text.
8. `Order Date` — date-only `YYYY-MM-DD`.
9. `Currency` — ISO currency string (`char(3)`).
10. `Subtotal` — decimal text from PostgreSQL `numeric(20,4)`, formatted with four fractional digits.
11. `Total` — decimal text from PostgreSQL `numeric(20,4)`, formatted with four fractional digits.
12. `Created At` — ISO-8601 UTC timestamp with millisecond precision.
13. `Updated At` — ISO-8601 UTC timestamp with millisecond precision.

The current selected columns are non-null in the schema; no null token is emitted. Output follows existing conventions: UTF-8 BOM, CRLF rows, quoted and escaped text, formula-like text prefixed safely, and numeric values emitted as exact decimal strings. Customer and warehouse names are live related values, not historical snapshots; this is part of the synthetic baseline and a known limitation.

Filters supported: order status, customer ID, warehouse ID, inclusive order-date `from`/`to`, and case-insensitive order-number substring. Results are organization-scoped and restricted to active warehouses the requester can access. The controller requires `sales:read`; the worker and download recheck active membership and warehouse grants. The expected order is `createdAt DESC, id DESC`.

This is a synthetic baseline contract, not a confirmed finance-team agreement. Preserve this header and row mapping during the recorded investigation unless the owner approves a versioned contract change.

## Local prerequisites and database isolation

- Node.js `>=24.22.1`, npm workspace dependencies, and PostgreSQL.
- A new local database named exactly `inventory_project_dawn`; do not point these commands at `inventory_dev` or a customer database.
- Redis and the configured local S3-compatible service for asynchronous exports. Existing Compose defaults bind these to loopback; check `.env` for the configured ports without copying credentials into chat or source control.
- A registered, email-verified active user in the dedicated database. Set `PROJECT_DAWN_OWNER_EMAIL` to that user's email; the generator adds the user as OWNER of the synthetic organization and does not change the user's password or other memberships.

Create the database only if it does not already exist. Example, adjusting port and local PostgreSQL role for this machine:

```sh
createdb --host=127.0.0.1 --port=5432 --username=inventory inventory_project_dawn
```

Configure a dedicated URL in the current shell; do not place production credentials here:

```sh
export PROJECT_DAWN_DATABASE_URL='postgresql://<local-user>:<local-password>@127.0.0.1:5432/inventory_project_dawn?schema=public'
export DATABASE_URL="$PROJECT_DAWN_DATABASE_URL"
export DATABASE_SCHEMA=public
```

The password must be URL-encoded when it contains reserved URL characters. Apply the existing migration set to this new database only:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npm run db:migrate:deploy --workspace=@inventory/api
```

The migration adds export metadata and a sales-order ordering index. The index on the existing `sales_orders` table uses `CREATE INDEX CONCURRENTLY` to avoid a long write-blocking index build. Do not run this migration on a production or customer database as part of Project Dawn preparation.

## Register the synthetic owner and seed

Start the local services with their dedicated database URL and the Project Dawn feature enabled:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED=true SALES_ORDER_EXPORT_BATCH_SIZE=500 npm run dev:api
npm run dev:web
```

Open `http://localhost:3000`, register and verify a local account using the development verification mailbox, then set `PROJECT_DAWN_OWNER_EMAIL` in the shell to that same account. The API feature flag is off in production by default; do not enable it outside this local experiment.

Seed exactly 50,000 reproducible draft orders with one valid line each, 100 synthetic customers, 20 products, three branches/warehouses, varied dates and exact NGN amounts. The generator uses seeded randomness, stable synthetic identifiers, and 500-order insert transactions. Every 20th order is cancelled through `SalesOrdersService.cancel`, which records the normal status/audit/outbox transitions and does not reserve stock for draft cancellation.

**The following command writes synthetic data and requires explicit confirmation. Do not run it until you have verified the dedicated local database target and approve seeding it.**

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public PROJECT_DAWN_OWNER_EMAIL='<verified-local-user-email>' npm run project-dawn:seed -- --confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY
```

The generator refuses remote hosts, non-local database names, production `NODE_ENV`, wrong schemas, missing explicit confirmation, and an already initialized synthetic organization. It does not reset or overwrite. It prints progress every 500 inserts and a final status count.

Verify the exact count without modifying data:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npm run project-dawn:verify
```

Reset only the generated draft/cancelled sales orders under the exact `project-dawn-synthetic` organization. The script refuses if it finds reservations, invoices, picks, fulfillments, or any status beyond DRAFT/CANCELLED. It keeps the synthetic organization, owner membership, products, customers, branches, warehouses, and unit. This also requires explicit confirmation:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npm run project-dawn:reset -- --confirm-reset-project-dawn-synthetic-orders
```

## Run and download an export

Use a valid local access token. Login returns an access token; list/select the synthetic organization using the existing authenticated `/api/v1/organizations` and `/api/v1/organizations/{organizationId}/select` endpoints so the token is scoped to this organization. Do not include credentials or tokens in logs or saved files.

Queue an export (a new idempotency key is required for each distinct run):

```sh
curl -sS -X POST 'http://localhost:4000/api/v1/organizations/current/sales/order-exports' \
  -H 'Authorization: Bearer <access-token>' \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: project-dawn-run-001' \
  -d '{}'
```

Poll status with `GET /api/v1/organizations/current/sales/order-exports/<export-id>`. Download only after status is `COMPLETED`:

```sh
curl -fS 'http://localhost:4000/api/v1/organizations/current/sales/order-exports/<export-id>/download' \
  -H 'Authorization: Bearer <access-token>' -o project-dawn-sales-orders.csv
```

The default batch size is 500 and may be set by `SALES_ORDER_EXPORT_BATCH_SIZE` (1–5000). For the recording target set it explicitly to 500. On an unchanged 50,000-order dataset that yields 100 full data batches; a final empty probe may be issued to detect end-of-data. API worker logs show the duration of each page query and its first/last IDs. They do not calculate p95 automatically in this baseline.

## Read-only PostgreSQL inspection

Run the provided SQL from pgAdmin's query tool or `psql` while connected to `inventory_project_dawn`:

```sh
psql "$PROJECT_DAWN_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/benchmarks/project-dawn-sales-orders.sql
psql "$PROJECT_DAWN_DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/benchmarks/project-dawn-indexes.sql
```

For pgAdmin, register a server using host `127.0.0.1`, the configured local PostgreSQL port, database `inventory_project_dawn`, and your local role/password. Use the Query Tool to open the two SQL files. Never use the production server or a database containing customer records.

The second script reads `pg_stat_activity`, `pg_locks`, and `pg_indexes`. It is read-only. PostgreSQL may restrict visibility into other users' sessions unless the role has `pg_read_all_stats` or superuser privileges. During recording, inspect query age, wait events and granted/pending lock modes; do not terminate sessions or change lock/database settings as part of this prep.

## Relevant source files

- `apps/api/prisma/schema.prisma` and `apps/api/prisma/migrations/20261206120000_project_dawn_sales_order_exports/migration.sql` — export metadata and the order-list index.
- `apps/api/src/sales/sales-order-exports.controller.ts`, `sales-order-exports.service.ts`, `sales-order-export.processor.ts`, `sales-order-exports.dto.ts`, and `sales-order-export-csv.ts` — API, access control, queued paging, batch logging, and CSV contract.
- `apps/api/src/sales/sales-order-export-access.ts` — shared active-membership and warehouse-scope checks.
- `apps/api/src/sales/sales-orders.service.ts` and `apps/api/src/sales/sales-orders.controller.ts` — existing sales-order permissions, filters, and baseline ordering reference.
- `apps/api/src/reporting/report-export-storage.ts` and `apps/api/src/reporting/report-csv.ts` — reused private object storage and CSV escaping.
- `scripts/benchmarks/generate-project-dawn-orders.mjs` — local-only, explicit-confirmation synthetic data generator and scoped reset.
- `scripts/benchmarks/project-dawn-sales-orders.sql` and `project-dawn-indexes.sql` — read-only dataset, index, activity, and lock inspection.

## Known limitations and recording checklist

- OFFSET/LIMIT may shift under concurrent inserts/deletes; this is the baseline behavior under investigation.
- No export-wide PostgreSQL snapshot is held. Related customer/warehouse names are read at page time.
- The source ordering index does not establish a 500ms latency result. Use `EXPLAIN (ANALYZE, BUFFERS)` only against the isolated synthetic database.
- No exact completeness/duplicate verifier, concurrency experiment, keyset pagination, or p95 calculator is implemented in this preparation phase.
- No real finance consumer contract has been provided; the documented v1 contract is synthetic.
- Batch-duration logs measure the page query; serialization and object-storage time are not included in that duration.
- Do not claim the workflow is end-to-end ready until migration status, exact seed count/status, full CSV header and row count, 100 logged data batches, and a repeatable isolated PostgreSQL run have been observed. Record actual batch timings and compute p95 separately during the investigation.
- Before recording, confirm the API, web, PostgreSQL, Redis and local object-storage services are healthy; select the synthetic organization; verify no customer organization is involved; run one export; inspect the file and logs; and record observed values without asserting the 500ms target unless measured.
