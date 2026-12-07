# Project Dawn sales-order export preparation

## Purpose and status

This guide prepares a local-only synthetic workflow for investigating large sales-order exports. The export uses the existing `SalesOrder` model and does not modify inventory balances, stock movements, invoices, or customer organizations. The baseline deliberately uses deterministic `createdAt DESC, id DESC` ordering with OFFSET/LIMIT so the later investigation can examine behavior under concurrent writes. It does not implement keyset pagination or an export-wide database snapshot.

**Preparation verification status:** the existing Project Dawn migration was applied successfully through the repository Prisma configuration to the isolated `inventory_project_dawn` and local development `inventory_dev` databases. The last verified status showed 23/23 migrations in each. `CREATE INDEX CONCURRENTLY` succeeded via `migrate deploy`; the index is `sales_orders_organization_id_created_at_id_export_idx`. The later progress migration `20261207120000_sales_order_export_progress` is additive and has been created but was not applied in this session: PostgreSQL at localhost:5433 was unavailable. Check migration status before applying it. No 50,000-order seed, real CSV export, or benchmark has run. The seeder requires the explicit `--confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY` argument and refuses non-local hosts or any database other than `inventory_project_dawn`.

## Architecture

- NestJS routes live under `/api/v1/organizations/current/sales/order-exports`.
- `SalesOrderExportsService` derives organization context from the active authenticated membership, stores filters and the authorized warehouse scope, and creates an idempotent job record.
- BullMQ dispatches the job. `SalesOrderExportProcessor` fetches one bounded sales-order page at a time and streams CSV to a temporary file before private object storage upload.
- Each batch emits `databaseFetchDurationMs`, which times only the awaited Prisma sales-order page retrieval. It excludes row serialization/CSV writing and object-storage upload; it is not end-to-end batch latency.
- BullMQ uses a queue prefixed by `PROJECT_DAWN_QUEUE_NAMESPACE` (letters, digits, hyphens, or underscores), defaulting to `NODE_ENV` or `local`. Set a unique namespace per environment when Redis is shared.
- Downloads are streamed through the authenticated API. The API rechecks the requester's current membership and the downloader's current warehouse scope.
- Existing inventory/reporting export code remains a separate workflow. The new job table uses the shared export status enum and existing CSV serializer/storage conventions.

The export's OFFSET pages are separate queries. Sorting is deterministic for an unchanged set, but the job does not promise a common PostgreSQL snapshot. Inserts, edits, and deletes concurrent with the export are intentionally left as an investigation scenario.

## Persisted export progress

The additive migration `20261207120000_sales_order_export_progress` adds the initial `total_record_count`, `completed_batches`, and `progress_stage` fields to each job. Existing `row_count` is the number of CSV rows written and is updated only after a full batch has been consumed by the file stream. `expected_batch_count` is derived from the counted total and saved `batch_size`; it is not a separate database counter. The API also returns `processed_records`, `progress_percentage`, `elapsed_ms`, and `record_count_changed`, alongside the existing status and timestamps.

The processor counts with the same organization, saved accessible-warehouse set, and normalized filters used by its `findMany` pages. Progress is the actual persisted `row_count / total_record_count`, capped below 100 while status is not `COMPLETED`; the API returns 100 only after private storage upload succeeds and the job status is persisted as `COMPLETED`. An empty dataset remains at 0% until its header-only CSV is uploaded and completed, then reaches 100% with zero data batches. Each completed batch adds one progress database write. The count is an initial observation, not a snapshot: if the final CSV row count differs, the response reports `record_count_changed` and the UI explains expected versus exported rows. OFFSET/LIMIT can still duplicate or omit records under concurrent mutations without changing the final count; this feature does not claim completeness or snapshot consistency.

The status endpoint's progress fields are persisted/derived from the export row, so history can resume polling after a browser refresh. Poll active status once per second. Retry increments the retry generation and resets processed/expected/batch/timestamp/file progress before the next attempt; a failed final attempt retains its completed-batch progress and never reports 100%.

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
- A registered, email-verified active user in the dedicated database. Set `PROJECT_DAWN_OWNER_EMAIL` to that user's email. The generator reuses an existing active membership; it adds an OWNER membership only when the synthetic organization has no members and no business/master data. It never changes the user's password or other memberships.

Start and inspect the local services using the repository Compose service names:

```sh
docker compose up -d postgres redis s3mock
docker compose ps
```

Derive a dedicated URL from the local `.env` connection without printing its credentials. Check whether the database exists before creating it. The current local `.env` maps PostgreSQL to port 5433; Compose's fallback when `POSTGRES_PORT` is unset is 5432. The command derives host, port, role, and credentials from `.env`:

```sh
export PROJECT_DAWN_DATABASE_URL="$(node --env-file-if-exists=.env --input-type=module -e 'const url = new URL(process.env.DATABASE_URL); url.pathname = "/inventory_project_dawn"; url.searchParams.set("schema", "public"); process.stdout.write(url.toString())')"
export PROJECT_DAWN_ADMIN_URL="$(node --env-file-if-exists=.env --input-type=module -e 'const url = new URL(process.env.DATABASE_URL); url.pathname = "/postgres"; url.searchParams.delete("schema"); process.stdout.write(url.toString())')"
if [ "$(psql "$PROJECT_DAWN_ADMIN_URL" -Atc "SELECT 1 FROM pg_database WHERE datname = 'inventory_project_dawn'")" != "1" ]; then
  createdb --maintenance-db="$PROJECT_DAWN_ADMIN_URL" inventory_project_dawn
fi
```

Configure a dedicated URL in the current shell; do not place production credentials here:

```sh
export DATABASE_URL="$PROJECT_DAWN_DATABASE_URL"
export DATABASE_SCHEMA=public
```

The password must be URL-encoded when it contains reserved URL characters. Inspect migration status, then apply the existing additive migration set to this dedicated database:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npx prisma migrate status --config prisma.config.ts
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npm run db:migrate:deploy --workspace=@inventory/api
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npx prisma migrate status --config prisma.config.ts
```

The migration adds export metadata and a sales-order ordering index. Its `CREATE INDEX CONCURRENTLY` statement was verified through the existing Prisma migration configuration on both local databases. Do not run this migration on a production or customer database as part of Project Dawn preparation.

## Register the synthetic owner and seed

In one terminal, start the API against the isolated DB. The web server runs in a second terminal:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED=true PROJECT_DAWN_QUEUE_NAMESPACE=project-dawn-local SALES_ORDER_EXPORT_WORKER_ENABLED=true SALES_ORDER_EXPORT_BATCH_SIZE=500 npm run dev:api
```

```sh
npm run dev:web
```

Open `http://localhost:3000`, register and verify a local account using the development verification mailbox, then set `PROJECT_DAWN_OWNER_EMAIL` in the API shell to that same account. The export feature is disabled unless `PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED=true` is explicit; do not enable it outside this local experiment.

Seed exactly 50,000 reproducible draft orders with one valid line each, 100 synthetic customers, 20 products, three branches/warehouses, varied dates and exact NGN amounts. The generator uses seeded randomness, stable synthetic identifiers, and 500-order insert transactions. Every 20th order is cancelled through `SalesOrdersService.cancel`, which records the normal status/audit/outbox transitions and does not reserve stock for draft cancellation.

**The following command writes synthetic data and requires explicit confirmation. Do not run it until you have verified the dedicated local database target and approve seeding it.**

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public PROJECT_DAWN_OWNER_EMAIL='<verified-local-user-email>' npm run project-dawn:seed -- --confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY
```

The generator refuses remote hosts, non-local database names, production `NODE_ENV`, wrong schemas, and missing explicit confirmation. It takes an exclusive PostgreSQL advisory lock so seed and reset commands cannot overlap. Organization and master-data setup uses one serializable transaction and reuses/validates existing synthetic records. Deterministic order/line batches are inserted together transactionally and existing rows are validated; rerunning the same seed command resumes missing batches without duplicates. Inconsistent records fail closed and are not overwritten. It prints progress every 500 orders and a final status count.

If seeding is interrupted, rerun the same confirmed seed command with the same owner email. It validates completed batches and resumes missing ones. To deliberately clear and reseed, run the confirmed reset below, then rerun seed. Reset uses a serializable transaction, locks the synthetic orders, repeats all status/reservation/invoice/pick/fulfillment safety checks inside the transaction, and removes only sales-order documents plus their scoped audit/outbox/idempotency events. The synthetic organization, membership, products, customers, categories, units, branches, and warehouses remain. If any order progressed beyond DRAFT/CANCELLED or has dependent stock/finance activity, reset refuses before deleting anything.

Verify the exact count without modifying data:

```sh
DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npm run project-dawn:verify
```

Reset only the generated draft/cancelled sales orders under the exact `project-dawn-synthetic` organization. The script refuses if it finds reservations, invoices, picks, fulfillments, or any status beyond DRAFT/CANCELLED. It keeps the synthetic organization, owner membership, products, customers, categories, branches, warehouses, and unit. The whole deletion plus safety check is one serializable transaction. This also requires explicit confirmation:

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

The default batch size is 500 and may be set by `SALES_ORDER_EXPORT_BATCH_SIZE` (1–5000). For the recording target set it explicitly to 500. On an unchanged 50,000-order dataset that yields 100 full data batches; a final empty probe may be issued to detect end-of-data. API worker logs show `databaseFetchDurationMs` for the Prisma page retrieval and its first/last IDs. This timer excludes CSV serialization/writes and object-storage upload. They do not calculate p95 automatically in this baseline.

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
