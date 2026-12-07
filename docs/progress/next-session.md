# Next session — Project Dawn synthetic export execution

Updated: 2026-12-07 (Africa/Lagos)

## Latest checkpoint — sales-order CSV export UI (2026-12-07)

- Implemented and wired the Sales Orders page **Export CSV** dialog and organization-scoped export history. Controls: export all/current filters, order number, status, date range, customer, warehouse. Each distinct payload gets a UUID `Idempotency-Key`; duplicate in-flight submits are blocked. History polls active job detail endpoints, reports PENDING/PROCESSING/COMPLETED/FAILED/EXPIRED, indeterminate progress, exported rows and size, and supports authenticated download/retry. Unauthorized errors provide a sign-in/organization-access hint.
- Reused existing controller/service/processor/CSV/storage. Backend baseline remains OFFSET/LIMIT; batch size configured at 500. No backend code/schema, migration, database rows, or roadmap statuses changed. No commit/push.
- UI checked in Chrome at `http://localhost:3000/sales-orders`: export button and drawer/filter controls render. Existing session showed synthetic owner but sales-order list/filter lookup/export-history displayed `Unauthorized`, so no export was submitted. A fresh `npm run dev:api` attempt compiled, mapped routes, then exited with `DATABASE_UNAVAILABLE`; `pg_isready` found no server at localhost ports 5433 or 5432. Redis also logged connection failure. Docker is installed as an app directory, but CLI daemon socket access was denied and `open -a Docker` could not locate the app. The API was stopped after the failed startup. Do not treat UI rendering as authenticated workflow acceptance.
- Current `.env` (read without printing secrets) targets `inventory_project_dawn` at localhost:5433, enables Project Dawn, worker, and batch size 500; S3 settings are present and Redis uses host/port config (not `REDIS_URL`). No DB writes, migration, seed, or reset were performed. PostgreSQL, Redis, S3, and worker availability were not verified; PostgreSQL/Redis are currently unavailable from this environment.
- Checks: `npm test` **80 pass, 0 fail, 7 skipped** (opt-in PostgreSQL/Redis integrations); typecheck, lint, format check, and root production build passed (31 Next routes). Build/test generated changes in `apps/web/next-env.d.ts` and `apps/web/tsconfig.tsbuildinfo`; both were restored to their original tracked content. `git diff --check` passed; final status includes only intended UI/CSS/progress files and the new export-controls component.
- API unit coverage in the test suite confirms CSV contract, 500-row OFFSET batches, warehouse scope, streaming/storage adapter, feature gating, cleanup handling, namespace, and authorization-before-pagination. Live DB creation, authenticated export API, Redis/BullMQ processing, S3 object upload/download, row correctness, and tenant-denial browser checks remain unverified.
- Roadmap is unchanged at **30/47**. Investigation exclusions remain: keyset pagination, export-wide snapshot consistency, automated final duplicate/missing checks, and p95 benchmark.

### Exact next steps

1. Start/recover Docker Desktop or PostgreSQL access, then restore PostgreSQL on localhost:5433 for `inventory_project_dawn`; confirm `pg_isready`, read-only Prisma migration status, and API readiness. Do not reset or seed the DB.
2. Restore Redis at `REDIS_HOST`/`REDIS_PORT` and verify local S3-compatible storage settings/reachability; restart API only after dependencies are healthy.
3. Refresh/re-authenticate the browser with the active synthetic owner using the supported login flow; verify current-org sales-order/customer/warehouse requests.
4. Through Chrome, queue one all-orders export and one filtered export, watch each status to completion, download and inspect both CSV files against the 13-column contract, and test organization/warehouse denial. Create no sales order unless permitted synthetic test data already exists and the operation is needed.
5. Record actual row counts and object sizes; don't claim completeness, p95, or snapshot semantics without their deferred investigation evidence. Keep roadmap count 30/47.

## Latest checkpoint — Project Dawn PCS precision comparison (2026-12-07)

- Current `develop` HEAD is `c71a0a6` (`origin/develop`). This fix and tests are uncommitted; no commit, push, migration, seed or reset. Initial worktree was clean.
- Fixed `assertRecord`'s type bug: JavaScript integers have `.toFixed()`, so precision `0` became string `"0.0000"` and falsely mismatched expected number `0`. Prisma schema says Unit.precision is Int/SmallInt. Decimal canonicalization is now opt-in for the product price field only; ordinary strings, booleans and integers require exact type/value.
- If PCS truly conflicts, the generator reuses or creates `PD-PCS` (`Project Dawn Pieces`) and a distinct `PD-SAFE-SKU-*` product series; it never updates PCS or prior products. This selection is stable across retries.
- Read-only SQL against configured `inventory_dev` and isolated `inventory_project_dawn` found no synthetic organization or PCS/PD-PCS unit in either. The reported row could not be inspected in this environment. No records were changed. Generator DB safety still only allows the dedicated `inventory_project_dawn`; it intentionally rejects `inventory_dev`.
- Checks: `npm run project-dawn:test` **9/9**; API build passed; generator `node --check` passed; `npm run lint -- --no-cache` passed; targeted Prettier check passed. No actual seed or 50,000-row count verification.

### Exact next actions

1. Register/verify a local owner in `inventory_project_dawn` (the generator cannot use `inventory_dev` under its existing safety guard).
2. Confirm `PROJECT_DAWN_DATABASE_URL` targets local `inventory_project_dawn`, then run:

   ```sh
   DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public PROJECT_DAWN_OWNER_EMAIL='<verified-owner-email>' npm run project-dawn:seed -- --confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY
   DATABASE_URL="$PROJECT_DAWN_DATABASE_URL" DATABASE_SCHEMA=public npm run project-dawn:verify
   ```

3. Record actual seed result and exact order/line counts; do not claim the 50,000-record dataset complete until verify succeeds.

## Latest checkpoint — Project Dawn preparation hardening (2026-12-06)

- Current branch `develop` is at `8104240` (`origin/develop`). Source and test changes for this checkpoint are uncommitted; no commit, push, migration, seed, reset, or database data mutation occurred. Preserve unrelated changes. The worktree was clean before this review; generated `apps/web/tsconfig.tsbuildinfo` was restored to HEAD after typecheck.
- Seed and reset are resumable and safely reusable after reset. Master records are reused and validated; deterministic order/line rows use duplicate-safe transactional batches; cancellation handles already completed rows. Reset takes the seed/reset advisory lock and runs its identity check, row lock, safety checks, and scoped deletes atomically in a SERIALIZABLE transaction. No confirmation-bearing seed/reset was run.
- Queue isolation uses `PROJECT_DAWN_QUEUE_NAMESPACE`; authorization filtering now precedes list pagination and totals; batch timing is explicitly database retrieval only (CSV serialization and object storage excluded). Setup guide now documents actual membership behavior and exact isolation/migration/seed/reset commands.
- The Prisma-configured migration with `CREATE INDEX CONCURRENTLY` is already applied. Read-only `migrate status` on isolated `inventory_project_dawn` reported 23 migrations up to date; catalog evidence from the previous approved migration run confirms the ordering index. No DDL was run in this checkpoint.
- Checks: `node --test apps/api/test/sales-order-export.test.mjs` **10/10**; `npm run project-dawn:test` **6/6**; `npm run typecheck`, `npm run lint -- --no-cache`, `npm run format:check`, and API build passed. The unconfirmed seed command exited safely before DB access. No actual seed/reset/export/benchmark was run. Rerun `git diff --check` after progress doc edits.
- Roadmap remains **30/47**. No task status/count change. Keyset pagination, export-wide snapshot consistency, automated duplicate detection and final p95 benchmark remain reserved for the investigation.

### Exact next actions

1. Rerun `git diff --check`; inspect `git status --short` and final diff.
2. Follow `docs/operations/sales-order-export-investigation-setup.md`. Start local dependencies, derive target URLs from `.env`, verify database identity, and run read-only migration status. Never reset/create over an existing database.
3. After explicit approval to write the synthetic dataset, run the documented seed command with `PROJECT_DAWN_OWNER_EMAIL` and its required confirmation. Run `npm run project-dawn:verify`. If resuming, rerun seed; use reset only with its separate explicit confirmation and only after rechecking isolation.
4. Start API and web against `inventory_project_dawn`; set `PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED=true`, a unique `PROJECT_DAWN_QUEUE_NAMESPACE`, and worker settings. Verify authenticated export and downloaded CSV using only synthetic tenant data. Record DB page-retrieval duration separately; do not treat it as full batch time.
5. Continue the recorded engineering investigation for completeness, duplicates, snapshot semantics and p95. These are not implemented or verified in this preparation checkpoint.

## Prior checkpoint — Project Dawn API startup crash fix

- Current branch `develop` is at `e393e17` (`origin/develop` resolves to the same commit), containing the Project Dawn implementation. Only progress documentation from this crash-fix session is uncommitted; no commit was created here.
- Root cause: local `.env` used `localhost:5433/inventory_dev` in development with the feature flag unset; the export feature defaulted on in non-production and queried a missing investigation table.
- Project Dawn export is now opt-in. If enabled without its table, worker initialization exits cleanly and export endpoints return `503 SALES_ORDER_EXPORT_SCHEMA_UNAVAILABLE`; cleanup scan failures are caught/logged.
- Read-only migration status showed exactly one pending migration on local `inventory_dev`; applied only `20261206120000_project_dawn_sales_order_exports` using `migrate deploy`. Catalog check confirmed its table and exact index; current counts are 2 sales orders and 0 export jobs. Migration is additive table/index DDL; no sales records were updated/deleted and no reset occurred.
- Rebuilt and started API against configured local services on temporary port 4400 with the feature flag unset, then with it enabled and workers disabled. Nest started in both runs; readiness returned **200** both times. Stopped each process after verification. No customer database was touched.
- Regression tests **8/8**, API build, lint, format check and diff check passed. Full suite was not rerun.

### Exact next steps

1. Normal local API startup works with Project Dawn flag unset; the worker will not query its table.
2. The configured local `inventory_dev` and isolated `inventory_project_dawn` databases now include all 23 migrations. To use the feature, set `PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED=true`, enable the worker and required storage/Redis services, restart, and verify readiness. Do not migrate production/customer databases for this investigation.
3. Keep the 50k generator pointed only at the empty isolated `inventory_project_dawn`. The explicitly required safety confirmation has not been received; do not seed or reset. Resume the prior Project Dawn checkpoint after confirmation.

## Baseline implementation checkpoint — before startup fix

- Repo `/Users/newuser/Documents/GitHub/inventory`, branch `develop`, entry HEAD `d33c0ee`, clean at entry. Project Dawn source/migration/tests/docs are now in commit `e393e17`; preserve this implementation.
- Built an investigation-only sales-order export workflow: organization and active warehouse authorization; idempotent job creation/retry; queue processing; private storage; status/list/download API; 13-column sanitized CSV; deterministic `createdAt DESC, id DESC` OFFSET/LIMIT batches, batch size default 500 (configurable cap 5000), batch timing logs. Snapshot consistency, keyset pagination, cross-batch completeness, actual 50k export, and p95 remain unverified/incomplete by design.
- Added isolated deterministic 50k synthetic generator and read-only verify/reset tools. Explicit confirmation is required by the user's request. **No seed or reset was run**; the database currently has 0 orders and 0 export jobs.
- A new local database `inventory_project_dawn` was created only after confirming it was absent. All 23 current migrations applied to that new empty DB, including `20261206120000_project_dawn_sales_order_exports`; catalog verification confirmed `sales_order_exports` and the new `sales_orders` index. At that checkpoint no migration had yet been applied to `inventory_dev`; the later crash-fix checkpoint records the subsequent additive local migration.
- API readiness at port 4400 could not be tested because no API process was reachable. Browser acceptance and actual API/CSV download/storage testing remain pending.
- Final checks: API build, Prisma validation, typecheck, lint, formatting check, production build, focused `node --test apps/api/test/sales-order-export.test.mjs` **5/5**, full `npm test`: API/shared **75 passed, 0 failed, 7 skipped**; web **8/8**; `git diff --check` passed. Opt-in DB/Redis tests were skipped, not passed as integrations. No 50k benchmark or p95 claim.
- Roadmap unchanged at **30/47**. Project Dawn is investigation work, not a new roadmap task. No commit/push.

### Exact next steps

1. Ask the owner for the explicit safety confirmation required before seeding the isolated database. Without confirmation, continue only with non-seeding code/doc review. Do not run reset.
2. Before seeding, confirm ignored `.env` still targets local `inventory_project_dawn` on the verified local PostgreSQL host/port, set `PROJECT_DAWN_OWNER_EMAIL` to an active local owner email, and ensure the owner has an active organization membership. Do not disclose credentials. Run `npm run project-dawn:seed` only after explicit confirmation; the command also requires `--confirm-synthetic-seed=PROJECT_DAWN_LOCAL_ONLY`, enforced by the script. It should generate 50,000 orders and associated safe fixtures. Then run `npm run project-dawn:verify` and retain the non-sensitive run/org ID.
3. Start the API and web against only `inventory_project_dawn`, set `PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED=true`, and configure worker enabled with object storage. Use `docs/operations/sales-order-export-investigation-setup.md` for exact routes, payload and contract. Verify readiness before export and confirm only that isolated owner can access the tenant.
4. Create and download the export through the documented authenticated API (and UI if available); inspect persisted metadata and private storage; verify exactly 50,000 data rows, all unique identifiers present once, correct stable ordering, and no leakage beyond organization/warehouse scope. Capture each logged batch duration, calculate p95, and state whether it meets 500ms. Do not convert a build/unit pass into performance acceptance.
5. Record measured findings and open gaps. A production-grade immutable snapshot over both order rows and line rows, safe bounded transaction duration, mutation behavior during export, retry/idempotency, and actual latency need separate verification/design. Do not implement keyset/snapshot unless the owner advances from investigation to that implementation scope.
6. Keep roadmap at **30/47** and do not alter inventory/reporting behavior. No further migration is required for the current baseline unless schema changes are proposed. Do not commit/push.

### Blockers and outstanding verification

- Required explicit synthetic seed confirmation has not arrived. The generator has not run.
- API port 4400 was unreachable; no readiness, authenticated API, browser, or CSV/object-storage flow was exercised.
- No actual 50k population, identifier completeness/duplicate scan, batch timings, p95, or 500ms acceptance result.
- OFFSET/LIMIT baseline is not snapshot-consistent. Concurrent inserts/updates may produce omissions/duplication; line consistency is not guaranteed across pages. This is an acknowledged investigation finding, not production acceptance.
- The additive migration has been applied to both local `inventory_dev` and isolated `inventory_project_dawn`; no customer database migrated.

## Historical checkpoint — inventory reconciliation investigation

## Latest checkpoint — posting concurrency and reconciliation

- Started on `develop` at `7f21dd6`; worktree was clean. Current changes are uncommitted. Preserve them; no commit/push/migration/reset/business-data mutation.
- Traced inventory schema/services/tests and added `scripts/inventory/reconcile-diagnostics.sql`, a read-only psql diagnostic scoped by explicit organization UUID. Added `docs/operations/inventory-reconciliation-investigation.md` describing architecture, scenario, findings, commands and limits.
- A new synthetic isolated PostgreSQL scenario exposed concurrent standalone receipts aborting at raw balance `SELECT FOR UPDATE`: Prisma surfaced PostgreSQL SQLSTATE 40001 as a raw-query failure, while the posting transaction's SERIALIZABLE mode caused the unnecessary abort. Changed standalone `InventoryPostingService.postWarehouseMovement` transactions to READ COMMITTED; the existing explicit balance row lock still serializes each warehouse/product write and checks availability/cost/adjustment snapshot only after lock acquisition. Callers that pass an outer transaction keep that transaction's isolation. This is the evidence-based targeted fix; no API/schema change.
- Opt-in inventory PostgreSQL suite passed **14/14** with the new scenario. It verifies exact final balance assertions for two products and two warehouses, duplicate receipt idempotency, concurrent receipts, sales reserve/pick/partial fulfill, transfer dispatch/receipt and adjustment plus correcting count; SQL compares ledger, balance, reservations and transit. Existing suite additionally passed race, rollback, retry and tenant tests. Read-only diagnostics ran against a nonexistent UUID and returned zero rows. No customer data was read or changed.
- Formal inventory reversal is not currently exposed by the posting service/DTO. The scenario's second stock count corrects the prior count via a compensating adjustment, not a linked `REVERSAL`. This limitation is documented; do not implement reversal without approved business semantics.
- Roadmap stays **30/47**; INV-006 remains complete, no count change. Docker socket access is blocked in sandbox, normal local DB probes return EPERM, but the isolated PostgreSQL test and read-only SQL were executed successfully with authorized loopback access. No large-scale EXPLAIN ANALYZE/performance benchmark was run.

### Final checks and immediate next steps

1. Current implementation checks completed: `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` (API/shared 70 pass, 7 skipped; web 8/8), `npm run qa:test` (33/33), `npm run build`, Prisma validation, and final opt-in isolated inventory PostgreSQL suite (14/14). Read-only diagnostic SQL parsed/executed against a nonexistent org UUID and returned zero rows. `git diff --check` passed and final status was inspected; no unrelated/generated files remain modified.
2. Use Chrome/API acceptance against an isolated synthetic QA organization once API/Redis/S3Mock are reachable; do not point the scenario or SQL at production/customer data.
3. No large-scale `EXPLAIN ANALYZE` or load benchmark was run. Do not interpret the two-product test timing as a performance benchmark.
4. Keep reconciliation API on-hand-only unless the owner authorizes an expanded response contract. Get approval for linked inventory reversal semantics before building that workflow.

## Latest checkpoint — QUALITY-003 implementation

- Repository `/Users/newuser/Documents/GitHub/inventory`, branch `develop`, starting HEAD `34b56e3`, clean at entry. New backup scripts/config/docs are uncommitted. Preserve them and unrelated changes; no commit, push, deployment, database mutation or credentials touched.
- Implemented manual encrypted backup tooling (`npm run backup:create|verify|recover|restore|status|retention:dry-run|test`), local and S3 providers, AES-256-GCM per-backup envelope encryption, local-key dev and AWS KMS provider, versioned HMAC-authenticated manifests, database advisory lock/repeatable-read snapshot, uploaded object read-back verification, interrupted manifest recovery, isolated restore/migration/aggregate reconciliation, status and dry-run retention. Production execution requires S3/KMS, public-access and ownership controls, explicit region/bucket owner and approved target values. No schedule, deletion, PITR/WAL, central alerting, off-host account or cloud resource is configured.
- Task status QUALITY-003 remains **IN_PROGRESS**; no count change (**30/47**). Actual new backup/restore path was not exercised. Existing local recovery-drill measurements in prior docs predate this implementation and are not evidence for its crypto/storage/restore path.
- Docker app directory exists but executable failed (`kLSNoExecutableErr`); daemon unavailable. PostgreSQL 16 is installed/stopped, but configured service expects PostgreSQL 18 at port 5433; 5432/5433 refused/no response. API/web unavailable; Redis/S3Mock loopback connections were blocked/unavailable. `qa:preflight` failed on unavailable services; no QA seed, migration, or data change.
- Checks: `backup:test` 8/8; `qa:test` 33/33; default `npm test` API/shared 70 passed, 0 failed, 7 skipped and web 8/8. Explicit PostgreSQL mode API/shared 70 passed, 3 failed before DB assertions, 4 skipped; web stage did not run. Typecheck, lint, formatting, production build, env validation, Prisma validation, and shell syntax passed. npm audits could not reach `registry.npmjs.org` (`ENOTFOUND`); current advisory status unknown.

## Exact next steps

1. Repair/install Docker Desktop so its executable and daemon are usable, then run `docker info` and `docker compose ps`. Alternatively provide the project's PostgreSQL 18 service on configured port 5433 plus Redis and S3Mock. Do not start PostgreSQL 16 as a substitute or reset/delete Docker volumes.
2. Once services respond, run read-only migration status and `npm run qa:preflight`. If owner identity fails, configure the already approved active QA OWNER credentials in ignored `.env`; do not reset passwords, change membership, or seed until preflight is READY.
3. Run `RUN_POSTGRES_INTEGRATION=1 npm test` and `npm run backup:test`. Keep skipped and connection-failed suites distinct; no result from this checkpoint counts the database suites as passing.
4. Configure only local development backup settings and a protected generated local test key. Use a non-production fixture database and a unique fresh empty restore target. Run `npm run backup:create`, capture its non-sensitive backup ID, `npm run backup:verify -- <backup-id>`, then `npm run backup:restore -- <backup-id>` with source and target URLs configured for Compose. Verify migration state, exact reconciliation and cleanup; never restore over source data. Then exercise S3Mock upload/readback and interrupted-manifest recovery with isolated test prefixes.
5. Before production use, obtain explicit recovery policy approval (frequency, RPO/RTO, retention, region/residency, recovery account and schedule). Validate KMS permissions, private/versioned bucket controls, independent-account restore, monitoring/alerts and WAL/PITR if required. Do not activate scheduler or deletion policy before approval.
6. Once QA preflight is READY, resume SALES-004 finance browser acceptance (invoice/PDF, partial/full payment, reversal/replacement, customer reconciliation, inventory non-mutation). Do not mark SALES-004 complete without evidence. QUALITY-003 stays IN_PROGRESS until new encrypted recovery path and approved targets are demonstrated.
7. Retry registry-backed npm audits once DNS is available. Keep roadmap count at **30/47** until ledger entries meet criteria.

## Blockers and outstanding decisions

- Docker executable/daemon unavailable; PostgreSQL 18 at 5433, API, frontend, Redis and S3Mock inaccessible in this run.
- No live verification of new encrypted archive, KMS, remote storage, manifest recovery, encrypted restore, migration/reconciliation, scheduler, status monitoring or recovery duration.
- No approved RPO, RTO, backup frequency, retention, hosting/data-residency, recovery account or production schedule.
- QA preflight cannot validate existing QA OWNER without local services. Do not alter credentials/membership or create seed data.
- npm registry DNS failure leaves dependency advisory state unknown.

## Latest checkpoint — business limits, CSP, Redis recovery

- Started on `develop` at clean HEAD `abd40c6`. Current work is uncommitted. Do not discard or commit it without instruction; no push/deploy.
- Implemented configurable shared Redis policies for invitations, product/opening-balance CSV previews, report export creation, and report export retry. Existing access-token, active membership and role/capability guards run before the limiter. User and active organization IDs are HMAC’d; throttle failures are generic `429` + `Retry-After`; Redis outage is fail-closed `503`. Export polling remains unthrottled. Exact defaults/configuration are in `docs/security/rate-limiting.md` and `.env.example`.
- Same Redis client restart/recovery test passed **1/1** using its own loopback Redis process with persistence disabled. Existing Redis store + two-API integration tests passed **2/2** using a separate disposable nonpersistent Redis at port 16379. Shared Redis was not touched.
- Implemented Next 16 nonce CSP with `CSP_MODE=off|report-only|enforce`, default local off and production report-only; production off throws. Per-page nonce replaces request-supplied nonce/policy, HTML is no-store, root layout request-header access makes all 38 routes dynamic. API JSON and Swagger have separate policies. Details/trade-offs: `docs/security/content-security-policy.md`.
- CSP browser tests passed **2/2 enforce + 2/2 report-only** against local production build. Public login/register navigation/forgot-password rendered, generated nonces varied, client nonce spoof was replaced, no unexpected CSP event occurred; an inline probe was blocked in enforce and reported/executed in report-only. API was down, so authenticated pages, API calls, PDF/CSV downloads and business operations were not tested under CSP.
- Final `npm test` passed: API/shared **70 passed, 0 failed, 7 skipped** (3 opt-in PostgreSQL and 4 opt-in Redis); web **8/8**. The API contract suite, including live loopback HTTP, passed with loopback-enabled execution. `npm run qa:test` **33/33**, focused business limiter **5/5**, auth/rate tests **8/8**, typecheck, lint, format, env validation, production build and `git diff --check` passed.
- Redis recovery passed **1/1**; existing Redis store/two-API plus business policy multi-client integrations passed **3/3** against isolated disposable Redis. CSP Playwright passed **2/2 enforce + 2/2 report-only** for public pages. Explicit PostgreSQL integrations failed **3/3** before assertions because PostgreSQL at `127.0.0.1:5433` is unavailable/blocked; `qa:preflight` could not reach local services. Authenticated API/browser CSP checks and database-backed revocation remain unverified. Both npm audits previously failed `ENOTFOUND`; current advisories unknown. Roadmap **30/47**, QUALITY-002 **IN_PROGRESS**.

### Exact next steps

1. Restore local Docker/PostgreSQL access without resetting the database. Confirm PostgreSQL readiness and migration status; then run the opt-in PostgreSQL integration suite and `npm run qa:preflight`.
2. Once preflight is ready, run authenticated API and browser acceptance for roles, tenant and warehouse boundaries, revocation, report-export lifecycle/downloads, and representative business workflows with CSP enforce mode. API was unavailable during public-page CSP tests; production CSP remains report-only.
3. Retry `npm audit --json` and `npm audit --omit=dev --audit-level=high` when npm registry DNS resolves. Review exact advisories and remediate only with compatible dependencies.
4. Confirm production Redis max-memory/eviction and alerting, actual trusted proxy configuration, and operational rate thresholds. Keep QUALITY-002 **IN_PROGRESS** and roadmap **30/47** until all security and acceptance gates pass.

## Previous checkpoint — distributed authentication rate limiting

## Latest checkpoint — distributed rate limiting

- Started from HEAD `61c7028` on `develop`; worktree was clean. Current modifications are uncommitted; preserve them. No commits, pushes, deployments, DB mutations, or QA fixture changes.
- Replaced the process-local auth Map with a Nest-injected ioredis sorted-set sliding-window store. Seven auth policies preserve the previous per-IP defaults; registration, login, resend-verification and password recovery have additional HMAC’d account dimensions. Lua uses Redis server time and UUID members, enforces each dimension atomically, expires keys, and returns precise retry delay. Redis has a dedicated reusable connection with auth/TLS support, bounded command/connect timeout, limited command retries and capped reconnect backoff. Auth endpoints await enforcement. Redis failure fails closed with 503 `RATE_LIMIT_UNAVAILABLE`; exhaustion responds 429 with `Retry-After`. Frontend handles the delay. Config is validated and documented.
- `ioredis@5.10.1` is explicitly declared in API package and package lock (already present via BullMQ). Trusted proxy remains explicit; live test proved untrusted XFF is ignored, and two-instance test verified a trusted loopback peer plus multiple forwarded hops resolve consistently.
- Verification: Redis integration **2/2 passed** against a disposable nonpersistent local Redis on port 16379, including concurrent store atomicity/expiry/failure and actual two-API HTTP sharing. The HTTP test distributed 10 allowed then 30 concurrent requests across two processes; exactly 10 concurrent requests were not rate-limited and 20 were 429. The test-only DB address deliberately refuses connections so it proves limiter behavior before auth DB lookup, not successful login. API contract **13/13**, focused auth/rate-limit **8/8**, web retry **2/2**, `npm run qa:test` **33/33**. Default `npm test`: API/shared 65 passed, 5 opt-in suites skipped; web 6/6. Typecheck, lint, format, production build, env validation and diff check passed.
- Final rerun after policy configuration reconciliation: API rebuild passed; focused auth/rate tests **8/8**; web retry tests **2/2**; `npm run validate:env`, full `npm test` (API/shared **65 pass, 5 skipped; web 6/6**), `npm run qa:test` (**33/33**), typecheck, lint, format check, and Next production build (**31 routes**) passed. The initial focused test used stale compiled API output; rebuilding `dist` fixed the mismatch before the passing focused and full-suite runs.
- Final `npm run qa:preflight` failed because API/frontend fetches failed and sandboxed Redis/S3 sockets returned `EPERM`; database identity, migrations and OWNER authentication were consequently not verified in this attempt. This is not evidence of invalid credentials or a passing OWNER check.
- Explicit `RUN_POSTGRES_INTEGRATION=1 npm test`: 65 pass, 3 fail, 2 skipped because DB at `127.0.0.1:5433` refused connections. `pg_isready` default 5432 no response and Docker daemon unavailable. Do not count these DB suites as passed. Both npm audits failed `ENOTFOUND registry.npmjs.org`; current advisories unknown.
- Roadmap unchanged at **30/47**; QUALITY-002 remains IN_PROGRESS. Temporary Redis server was shut down. No production Redis capacity behavior is claimed.

### Exact next steps

1. Restore local Docker/PostgreSQL access without resetting the database. Confirm PostgreSQL readiness and migration status; then run the opt-in PostgreSQL integration suite and `npm run qa:preflight`.
2. Once preflight is ready, run authenticated API and browser acceptance for roles, tenant and warehouse boundaries, revocation, report-export lifecycle/downloads, and representative business workflows with CSP enforce mode. API was unavailable during public-page CSP tests; production CSP remains report-only.
3. Retry `npm audit --json` and `npm audit --omit=dev --audit-level=high` when npm registry DNS resolves. Review exact advisories and remediate only with compatible dependencies.
4. Confirm production Redis max-memory/eviction and alerting, actual trusted proxy configuration, and operational rate thresholds. Keep QUALITY-002 **IN_PROGRESS** and roadmap **30/47** until all security and acceptance gates pass.

5. In isolated integration coverage, start Redis after a simulated outage and verify the same client reconnects and enforces limits again; then rerun both Redis suites.
6. Add justified configurable rate policies to expensive endpoints (invitations, imports, report export creation) using current user/org dimensions; do not invent restrictive traffic quotas.
7. Confirm deployment-specific production Redis memory/eviction/alert policy; current application bounds per-key entries and TTL but does not cap server-wide distinct-key cardinality.
8. Validate configured non-local trusted proxy HTTP behavior for the real deployment path; test currently uses explicitly allowlisted loopback proxy and multi-hop forwarding.
9. Build/report-only CSP for Next dynamic pages and Swagger and browser-validate before enforcement.
10. Retry both npm audit commands when registry DNS resolves; inspect exact advisory IDs/paths before compatible remediation.
11. Continue SECURITY matrix and access-revocation acceptance using isolated PostgreSQL fixtures when PostgreSQL/Docker are available. Run `RUN_POSTGRES_INTEGRATION=1 npm test`; it currently fails on connection refused 127.0.0.1:5433.
12. Re-run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run build`, `npm run qa:test`, Redis/Postgres opt-in suites and `git diff --check` after further edits. Keep QUALITY-002 IN_PROGRESS and count 30/47 until every gate has evidence.

## Previous trusted-proxy checkpoint (superseded by distributed rate-limit checkpoint above)

- Starting HEAD: `72db196` on `develop`, clean worktree at entry. Current source/docs edits are uncommitted; do not discard or commit them without request.
- `apps/api/src/common/trusted-proxies.ts` adds explicit trusted proxy parsing/validation. `apps/api/src/main.ts` sets Express trust proxy to `false` by default and only trusts configured IP/CIDRs via `API_TRUSTED_PROXIES`. `.env.example`, security architecture docs and DEC-012 were updated.
- Verification: API build and full production build passed; typecheck, lint, format check passed. Focused proxy config test passed. With loopback-enabled execution, full API contract file passed 13/13, including a live spoofed `X-Forwarded-For` test. Full `npm test` exited 0; its default opt-in PostgreSQL suites are skipped and are not counted as passed. Initial sandbox-only live test failed with EPERM but the permitted rerun passed. Both npm audits were retried and failed with `ENOTFOUND registry.npmjs.org`.
- No DB, migration, credential, membership, QA fixture, browser workflow or business data changes. No task newly completed; 30/47.
- Still outstanding for QUALITY-002: test trusted configured production proxy behavior through HTTP; Redis-shared atomic limits/policies and outage behavior; CSP compatible with Next/Swagger; broad authorization/resource matrix and immediate revocation evidence; current npm audit/advisory disposition. Current audit attempts failed with `ENOTFOUND`.

### Superseded trusted-proxy checkpoint steps

The following instructions were written before distributed Redis limiting was implemented. Use the latest checkpoint above for current work; retain these only as historical context.

1. The quality checks and untrusted-forwarded-header test are now complete for the proxy change. Add a live HTTP test for a configured trusted proxy and verify only an actual allowlisted peer can influence `request.ip`.
2. Inspect installed Redis/client dependencies and implement one Redis-backed atomic limiter integrated with existing auth controls. Keep policies configurable, bound connection/command timeouts, add isolated Redis tests for atomicity, expiration, shared instances and explicit outage behavior; do not flush shared Redis.
3. Design CSP for actual Next dynamic rendering and Swagger; use report-only first if necessary. Do not ship broad unsafe script directives or claim enforcement before browser validation.
4. Retry `npm audit --json` and `npm audit --omit=dev --audit-level=high` when registry DNS is accessible. Inspect exact advisories before updates; never use `--force` indiscriminately.
5. Continue authorization/revocation and export/upload security matrix against existing isolated PostgreSQL fixtures. Update QUALITY-002 evidence without inflating count until its acceptance criteria pass.
6. Resume QA browser acceptance below only after `npm run qa:preflight` returns READY for the exact existing OWNER account.

## Prior operational-browser checkpoint (historical context)

- Repository: `/Users/newuser/Documents/GitHub/inventory`; branch `develop`; starting HEAD `8ad0689`. Worktree began clean. Preserve the current uncommitted implementation and generated-file cleanup; do not commit, push or deploy.
- Roadmap remains **30/47**. SALES-004, REPORT-002, QUALITY-001, QUALITY-002 and QUALITY-003 remain IN_PROGRESS. No completed count change is supported.
- Latest escalated preflight: local target, API readiness, database identity/workspace, Redis, object storage, frontend `/login` and Prisma migration check READY; OWNER membership and authenticated access FAILED because the configured QA login is not an active OWNER/member of the exact approved QA organization.
- No scenario was seeded and no business data changed. Owner-selected safe path is to configure credentials for the existing active OWNER in ignored `.env`; do not create accounts, reset passwords, modify membership or disclose secrets.

## Implemented this session

- Added `operational-browser` fixture scenario to `scripts/qa/scenarios/registry.mjs` and `scripts/qa/workflow.mjs`: creates two run-named branches/warehouses and one unit/category/product/supplier/customer; returns before creating transaction documents. Its verifier checks active tenant product/master records, distinct warehouses, zero opening stock and no seeded transactions.
- Added exact-decimal inventory lifecycle reconciliation (`scripts/qa/inventory-reconciliation.mjs`) and regression tests for expected totals and mismatch/float/over-precision rejection.
- Added `tests/e2e/operations/inventory-lifecycle.spec.mjs`, manifest stage/document recording and fixture validation; it drives purchase creation and 60/40 receiving, 30-unit transfer with 10/20 receipts, sales confirmation, and 8/12 picking/fulfillment, then reads product-scoped persisted balances and stock movements for reconciliation. The test refuses to replay a run with prior browser mutations; authoritative recovery of incomplete browser stages is still manual and explicitly documented.
- Added `npm run qa:e2e:operations` and `docs/testing/operational-acceptance.md`, `docs/testing/inventory-reconciliation.md`, `docs/testing/qa-recovery.md`.

## Verification

- `npm run qa:test`: 33 passed, 0 failed, 0 skipped.
- Default `npm test`: 62 API/shared passed, 4 web passed, 0 failed; 3 opt-in PostgreSQL suites skipped.
- Explicit `RUN_POSTGRES_INTEGRATION=1 npm test` with loopback permission: 89 passed, 0 failed, 0 skipped. This included isolated randomized PostgreSQL schemas for inventory/catalog/suppliers/ledger/adjustments/reordering/imports/transfers/sales, auth/tenant/locations, and invoice/payment/reversal/report integration. It includes the new report API pagination regression: page one is stable across repeated reads, page one and page two contain distinct rows, total is preserved and ordering is consistent. The suites dropped only their own temporary schemas after cleanup.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build` (31 web routes) and `git diff --check`: passed.
- `QA_SCENARIO=operational-browser npm run qa:e2e:operations -- --list`, finance `--list`, and reports `--list`: one test each discovered. These were discovery only; no browser test was executed.
- Latest escalated `npm run qa:preflight`: FAILED only at OWNER membership and authenticated organization access. Standard sandbox preflight also showed fetch/EPERM network restrictions.
- `npm audit --json` and `npm audit --omit=dev --audit-level=high`: failed with registry DNS `ENOTFOUND registry.npmjs.org`; no current advisory results.
- No migrations were applied and no business/QA records were mutated.

## Exact next steps

1. In ignored `.env`, set `QA_EMAIL` and `QA_PASSWORD` to the previously selected existing account that is an active OWNER/member of the exact configured QA organization. Do not change the account or membership; never print values.
2. Run `npm run qa:preflight`; continue only when it returns `READY`.
3. `QA_SCENARIO=document-states npm run qa:seed`; record its printed run ID, then `QA_SCENARIO=document-states QA_RUN_ID=<id> npm run qa:verify` and `QA_SCENARIO=document-states QA_RUN_ID=<id> npm run qa:e2e:finance`. Inspect actual browser PDF content, payments/reversal, customer balance and inventory non-mutation. Do not mark SALES-004 complete unless all its gates pass.
4. `QA_SCENARIO=financial-exports npm run qa:seed`; record run ID; run `QA_SCENARIO=financial-exports QA_RUN_ID=<id> npm run qa:verify` and `QA_SCENARIO=financial-exports QA_RUN_ID=<id> npm run qa:e2e:reports`. Inspect all eight downloaded CSV files and exact report/API values. Server-side pagination/order/no-duplicate behavior now passes isolated PostgreSQL coverage; still exercise >1 page in the actual UI, plus role/tenant/warehouse/branch denial and revocation, and representative `EXPLAIN ANALYZE` using approved fixtures/actors.
5. After those dependency gates, create an operational run with `QA_SCENARIO=operational-browser npm run qa:seed`; record ID; verify with `QA_SCENARIO=operational-browser QA_RUN_ID=<id> npm run qa:verify`; execute `QA_SCENARIO=operational-browser QA_RUN_ID=<id> npm run qa:e2e:operations`. Do not run on a failed preflight. Inspect a prior partially-mutated manifest and authoritative persisted state before any retry; this browser suite fails closed rather than resubmitting ambiguous commands.
6. QUALITY-001 still needs invoice/payment and report integration on the same controlled operational scenario, retries/recovery, role/tenant/warehouse denials, and complete report/ledger reconciliation. Do not close it based only on current scenario implementation or isolated API integration tests.
7. Retry both npm audit commands when registry DNS works. Resolve or disposition exact advisory IDs and paths under QUALITY-002; do not use `npm audit fix --force`.
8. Rerun the required targeted/full checks after fixes; keep skipped tests separate from passed tests. Recalculate the 47-task count only from entries actually marked COMPLETED with evidence.

## Blockers and outstanding decisions

- **Owner action required:** provide/configure the existing approved QA OWNER account's login in ignored `.env`. The configured login currently authenticates but is not a current member/OWNER in the required QA organization.
- **Browser acceptance:** finance, reports and new operations test are discovered, not executed. No browser PDF/CSV downloads or UI workflows are accepted.
- **QUALITY-001 implementation gaps:** operations test currently fails closed after any recorded browser stage instead of automatic per-operation resume; finance and report are separate suites rather than reconciled in the same operational fixture; authorization and full reporting reconciliation are not in the new browser suite.
- **QUALITY-002:** npm registry DNS unavailable; current advisories are unknown.
- No production region/data residency or other new policy decisions were made.
