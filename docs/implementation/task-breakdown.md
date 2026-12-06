# Numbered task breakdown

Status: vocabulary: NOT_STARTED, IN_PROGRESS, BLOCKED, COMPLETED. DOC-001, PROD-001, FOUNDATION-001 through FOUNDATION-009, ARCH-001, INV-001 through INV-010, PROCUREMENT-001 through PROCUREMENT-003, SALES-001 through SALES-003, REPORT-001, and REPORT-003 are COMPLETED; PROD-002, ARCH-002, SALES-004, REPORT-002, QUALITY-001, QUALITY-002, and QUALITY-003 are IN_PROGRESS; remaining tasks are NOT_STARTED. Completed count: 30/47, counted from 47 unique task entries. SALES-004/REPORT-002 and QUALITY-001 evidence are in this ledger and `docs/progress/current-state.md`. The operational browser test is implemented and discoverable, but NOT RUN; owner membership is rejected by current preflight. No task was newly completed.

## Phase 0–2: research, product, architecture

### DOC-001: Research and planning baseline

**Files/modules affected:** docs/research/, docs/product/, docs/architecture/, docs/implementation/, docs/progress/, AGENTS.md.
**Description:** Review REA source documentation, public inFlow sources, current repository; create sourced product and architecture plans. **Priority:** P0. **Dependencies:** none. **Affected:** `docs/research/**`, `docs/product/**`, `docs/architecture/**`, `docs/implementation/**`, `AGENTS.md`, `docs/progress/**`. **Deliverables:** dated evidence ledger and detailed plan. **Acceptance:** all requested documents exist and separate evidence levels; source dates and access limits documented; application code not created. **Tests:** documentation link/path/consistency review. **Status:** COMPLETED.

### PROD-001: Validate target users and problem

**Files/modules affected:** docs/product/, docs/progress/decisions.md.
Description: Complete the initial product research and prepare user validation. Priority: P0. Dependencies: DOC-001. Affected product docs. Deliverables: research findings, target-segment hypotheses and interview guide (`docs/product/user-research-plan.md`). Acceptance: planning deliverables reviewed and owner authorizes implementation; interviews are explicitly deferred to pilot validation, with no participant findings claimed. Tests: research protocol/source review. Status: COMPLETED (owner-directed phase closure; interviews deferred).

### PROD-002: Approve MVP and business policies

**Files/modules affected:** docs/product/, docs/progress/decisions.md.
Description: Resolve open decisions: reservation point, negative stock, valuation, tax, scope, pricing assumptions. Priority: P0. Dependencies: PROD-001. Affected product and architecture docs. Deliverables: signed decision log. Acceptance: all architecture-blocking decisions have owner and value. Tests: scenario review. Status: IN_PROGRESS (core inventory/auth/tenancy assumptions supplied by owner as provisional in DEC-007; tax, pricing, segment and release commitments remain open).

### ARCH-001: Approve transaction and inventory semantics

**Files/modules affected:** docs/architecture/, docs/research/inflow-business-rules.md.
Description: Finalize on-hand/reserved/available/in-transit, transfer and reversal semantics. Priority: P0. Dependencies: PROD-002. Affected database, API, business rules. Deliverables: state diagrams and invariants. Acceptance: every stock transition has balanced ledger postings and rollback behavior. Tests: scenario matrix. Status: COMPLETED for the implementation contract (2026-11-02). Documented quantity definitions, stock transition flow, balanced movement/counterparty expectations, transaction rollback behavior, idempotency, reversal, concurrency and scenario acceptance matrix in `docs/architecture/inventory-semantics.md`, using owner-authorized provisional DEC-007 defaults. These are not validated accounting/customer requirements; PROD-002 remains open for release commitments and non-core business policies.

### ARCH-002: Approve tenant isolation/security model

**Files/modules affected:** docs/architecture/, docs/research/inflow-business-rules.md.
Description: Decide RLS, auth provider, MFA and support access. Priority: P0. Dependencies: PROD-002. Affected security/multi-tenancy docs. Deliverables: threat model and test plan. Acceptance: tenant boundary and support workflow accepted. Tests: threat-model review. Status: IN_PROGRESS (owner supplied provisional email/password, JWT access/rotating refresh, deferred MFA and strict organization-scope defaults; RLS/support access review remains open).

## Phase 3: foundation

### FOUNDATION-001: Repository and workspace foundation

**Files/modules affected:** workspace configuration, apps/web/, apps/api/, packages/shared/.
Description: Establish workspace package manager, web/API packages, shared schemas, lint/format/typecheck. Priority: P0. Dependencies: DOC-001 and explicit owner authorization to begin implementation. Owner-directed provisional policies in DEC-007 now authorize corresponding core auth, tenancy and inventory implementation; unapproved decisions remain release/customer-commitment gates. Affected root configs/apps/packages. Deliverables: reproducible workspace scripts. Acceptance: clean install/build/typecheck on supported Node; no business behavior yet. Tests: CI smoke/build checks. Status: COMPLETED.

### FOUNDATION-002: Local infrastructure and configuration

**Files/modules affected:** `compose.yaml`, `.env.example`, infrastructure/local/.
Description: Compose PostgreSQL, Redis and object storage; validated env schema and safe local defaults. Priority: P0. Dependencies: FOUNDATION-001. Deliverables: Docker Compose and `.env.example`. Acceptance: services start, health checks work, no secret committed. Tests: Compose config, env validation and startup/health smoke. Status: COMPLETED (2026-11-01; PostgreSQL, Redis and S3Mock are healthy in Docker Compose; env validation and Prisma validation pass; configured migrations are applied without resetting the database; host PostgreSQL on 5432 was preserved and project PostgreSQL uses 5433).

### FOUNDATION-003: API conventions and OpenAPI

**Files/modules affected:** apps/api/src/common/, apps/api/src/main.ts, OpenAPI configuration.
Description: Nest bootstrap, `/api/v1`, validation, error envelope, request IDs, Swagger. Priority: P0. Dependencies: FOUNDATION-001. Deliverables: API shell and spec endpoint. Acceptance: invalid DTO and unknown route return consistent errors. Tests: API contract tests. Status: COMPLETED (2026-10-31; 5 API checks including live HTTP smoke passed).

### FOUNDATION-004: Frontend shell/design tokens

**Files/modules affected:** apps/web/src/app/, apps/web/src/components/, apps/web/src/styles/.
Description: Next shell, routing, original design tokens, sidebar/topbar and state patterns. Priority: P1. Dependencies: FOUNDATION-001. Deliverables: responsive authenticated-layout shell. Acceptance: keyboard accessible nav and mobile reflow. Tests: component accessibility/smoke. Status: COMPLETED (2026-10-31; semantic navigation, skip link, visible keyboard focus, mobile menu/reflow; production build passed).

### FOUNDATION-005: CI, logs and health checks

**Files/modules affected:** .github/workflows/, apps/api/src/health/, apps/api/src/observability/.
Description: GitHub Actions CI, structured logs, health endpoints, dependency scanning. Priority: P0. Dependencies: FOUNDATION-001–003. Deliverables: workflow and operational baseline. Acceptance: CI blocks failed checks; logs carry request ID and omit secrets. Tests: CI workflow and log redaction checks. Status: COMPLETED (2026-10-31; CI YAML parses; request logs contain request IDs and omit URL/body; liveness passes and readiness accurately reports unconfigured service adapters).

## Phase 4: identity and locations

### FOUNDATION-006: User authentication and sessions

**Files/modules affected:** apps/api/src/identity/, apps/web/src/features/auth/, Prisma identity schema.
Description: Register/login/refresh/logout, verified email/session revocation per approved auth choice. Priority: P0. Dependencies: FOUNDATION-003, ARCH-002 (provisional baseline DEC-007 authorized). Deliverables: auth tables/API/UI. Acceptance: session lifecycle and rate limits work. Tests: auth integration/security tests. Status: COMPLETED (persistent auth migration applied; live PostgreSQL auth lifecycle and automated concurrency/reuse/rollback/expiry/logout tests pass; rate-limit behavior unit-tested. Same-origin proxy flow was previously smoke-tested. Production email, distributed rate limiting and interactive browser reload remain production/integration hardening, not claims of completion).

### FOUNDATION-007: Organization and membership

**Files/modules affected:** `apps/api/src/organizations/`, `apps/web/src/app/organizations/`, Prisma organization/membership schema.
Description: Create organizations, memberships, invite/accept/deactivate. Priority: P0. Dependencies: FOUNDATION-006. Deliverables: tenant context resolver. Acceptance: membership required for every organization-scoped route. Tests: tenant isolation tests. Status: COMPLETED (membership guard applies to organization-scoped routes; database-backed organization selection, cross-tenant denial, one-time concurrent invitation acceptance, email binding, expiry, deactivation and owner/member isolation tests pass. Authenticated organization management and invitation UI is present).

### FOUNDATION-008: RBAC and warehouse scope

**Files/modules affected:** apps/api/src/access/, apps/web/src/features/access/, Prisma RBAC schema.
Description: Roles/capabilities and per-warehouse grants. Priority: P0. Dependencies: FOUNDATION-007. Deliverables: guards/policy UI. Acceptance: deny by default and scope enforced in API. Tests: role × endpoint × scope matrix. Status: COMPLETED (role capability map covers every role/capability pair and denies unknown roles; organization routes declare required capabilities; member role and warehouse grant APIs/UI implemented; scoped warehouse list/detail endpoints use active membership and grant guards. PostgreSQL tests verify cross-organization grants fail, granted warehouses are visible, foreign/archived warehouses are denied, and grants are persisted. Full UI browser E2E remains pending).

### FOUNDATION-009: Branch and warehouse management

**Files/modules affected:** apps/api/src/locations/, apps/web/src/features/locations/, Prisma branch/warehouse schema.
Description: Branch/warehouse CRUD, active defaults, scope. Priority: P0. Dependencies: FOUNDATION-007–008. Deliverables: tables/API/settings screens. Acceptance: locations tenant-owned and referenced documents cannot cross tenants. Tests: CRUD/auth/integrity tests. Status: COMPLETED (additive Branch/AuditEvent schema and nullable composite-tenant warehouse-to-branch FK; tenant-scoped searchable/paginated APIs; RBAC and per-warehouse management guards; create/edit/archive/activate UI; transactional audit events. Migration `20261101150000_branches_and_location_audit` applied without reset; PostgreSQL integration suite passed 9/9, covering tenant integrity, lifecycle, audit and scope. Unit checks and manual Chrome registration/verification/login, organization setup, branch/warehouse creation and persistence passed. Fixed session restoration to retain the selected organization membership role so management controls render).

## Phase 5: catalog

### INV-001: Units and product categories

**Files/modules affected:** apps/api/src/catalog/, Prisma unit/category schema.
Description: Tenant units, product-specific base conversion and hierarchical categories. Priority: P0. Dependencies: FOUNDATION-009, ARCH-001. Deliverables: models/API/validation. Acceptance: valid conversion and same-tenant references enforced. Tests: unit conversion and tenant tests. Status: COMPLETED (2026-11-22). Opt-in PostgreSQL integration verified unit/category hierarchy tenant scope and product conversion uniqueness/foreign-unit denial. Authenticated HTTP created units/categories and created/listed product conversions. Dependencies FOUNDATION-009 and ARCH-001 are complete.

### INV-002: Product schema and validation

**Files/modules affected:** apps/api/src/catalog/products/, Prisma product schema and migrations.
Description: Product type, normalized SKU, barcode, prices/cost, base unit, archive. Priority: P0. Dependencies: INV-001. Deliverables: Prisma migration and indexes. Acceptance: unique SKU policy; Decimal-safe money; no direct quantity field writes. Tests: schema and validation tests. Status: COMPLETED (2026-11-22). Opt-in PostgreSQL integration verified product create/list/detail/edit/archive, normalized SKU/barcode uniqueness, Decimal-safe cost/prices, tenant denial and conversion references. Product inventory is projected through inventory balances, not a product quantity field. Authenticated HTTP created and edited products.

### INV-003: Product catalog APIs and table

**Files/modules affected:** apps/api/src/catalog/products/, apps/web/src/features/products/.
Description: Create/edit/archive/search/filter/paginate products. Priority: P0. Dependencies: INV-002, FOUNDATION-004. Deliverables: API/UI. Acceptance: search SKU/name/barcode and enforce tenant scope. Tests: API/filter/auth/UI tests. Status: COMPLETED (2026-11-22). PostgreSQL integration verified name/SKU/barcode search, pagination, lifecycle and cross-organization denial. Authenticated HTTP verified create/edit/search/archive/conversion routes; production build includes `/products` and `/products/[productId]`. Browser interaction remains in broader UAT.

### INV-004: Product import/opening balance workflow

**Files/modules affected:** apps/api/src/imports/, apps/api/src/inventory/opening-balances/, apps/web/src/features/imports/.
Description: Preview CSV, validate duplicates and commit opening stock through ledger. Priority: P1. Dependencies: INV-003, INV-006. Deliverables: import job and preview screen. Acceptance: failed rows do not partially post; opening balances trace to source. Tests: file validation/idempotency/rollback tests. Status: COMPLETED (2026-11-22). Opt-in PostgreSQL integration verified preview side-effect isolation, tenant denial, product/opening commit replay, source-linked opening ledger postings, invalid-row rejection and outbox-failure rollback. Authenticated HTTP verified multipart product and opening-balance preview/commit; warehouse reconciliation remained consistent. Migration `20261108180000_product_imports` is applied; current migration status is 19/19.

## Phase 6: inventory engine

### INV-005: Inventory movement and audit schema

**Files/modules affected:** apps/api/src/inventory/ledger/, Prisma stock movement and audit schema.
Description: Immutable movements, document refs, actor, cost snapshot, idempotency and audit. Priority: P0. Dependencies: INV-002, ARCH-001. Deliverables: ledger migration/repository. Acceptance: posted movement cannot be edited/deleted; tenant composite constraints. Tests: append-only and integrity tests. Status: COMPLETED (2026-11-06). Disposable PostgreSQL integration deployed the migrations and confirmed movement UPDATE and DELETE are rejected by the database trigger; tenant-scoped references, document/cost data, idempotency, and outbox persistence were exercised through postings. The generated test schema was dropped after the run; owner data was not modified.

### INV-006: Balance projection and posting service

**Files/modules affected:** apps/api/src/inventory/balances/, apps/api/src/inventory/posting/, Prisma balance schema.
Description: Transactional balance update/reconciliation API, row locking and conflict policy. Priority: P0. Dependencies: INV-005. Deliverables: domain service and reconciliation query. Acceptance: projection equals ledger; duplicate idempotency returns same result. Tests: concurrency, rollback, reconciliation. Status: COMPLETED (2026-11-06). Disposable PostgreSQL integration verified opening stock, receipts, fulfillment, weighted-average cost, reservation-floor enforcement, idempotent replay and conflicting payload rejection, failed-outbox rollback, stale competing count safety, and balance-to-ledger reconciliation. Transfer batch posting and reservation lifecycle remain separate future tasks. Follow-up investigation (2026-12-06): concurrent standalone receipt commands reproduced SQLSTATE 40001 because the serializable posting transaction used a raw balance-row `SELECT FOR UPDATE`; switched that narrow transaction to READ COMMITTED while retaining the explicit row lock. Added two-product/two-warehouse reconciliation coverage for ledger, reservations, transit, retry, concurrent receipts, fulfillment and count correction; isolated PostgreSQL suite passed 14/14. Formal linked inventory reversal remains unsupported and is documented as an open domain workflow; no roadmap status/count change.

### INV-007: Stock adjustment/count

**Files/modules affected:** apps/api/src/inventory/adjustments.*, apps/web/src/app/inventory/.
Description: Draft count, delta preview, reason, post and movement history. Priority: P0. Dependencies: INV-006, INV-003. Deliverables: adjustment API/UI. Acceptance: never edit balance directly; permission and reason enforced. Tests: adjustment/auth/audit tests. Status: COMPLETED (2026-11-22). Isolated PostgreSQL tests verify posting, stale snapshot safety, reserve floor, audit/outbox, rollback, reconciliation and movement history; regression coverage rejects cross-tenant adjustment posting. Authenticated HTTP verified adjustment creation/posting and cross-tenant denial; warehouse-clerk balance access was denied without a grant and allowed after a scoped grant. UI route is build-verified; interactive browser workflow remains in QUALITY-001 UAT.

### INV-008: Stock transfer lifecycle

**Files/modules affected:** apps/api/src/inventory/transfers/, apps/web/src/features/inventory/transfers/.
Description: Draft, dispatch, in-transit, receive/shortage reconciliation. Priority: P0. Dependencies: INV-006, FOUNDATION-009. Deliverables: transfer APIs and screens. Acceptance: source/outbound and destination/inbound ledger entries are atomic and idempotent. Tests: partial receipt, concurrency, rollback, scope. Status: COMPLETED (2026-11-22). Additive transfer/constraint migrations are applied; isolated PostgreSQL tests verify partial/full receipt, over-receive rejection, dispatch/receipt replay, competing concurrent receipts and dispatches, outbox rollback, tenant denial and warehouse grants. Authenticated HTTP verified dispatch and receive replays without duplicate posting and reconciled source/destination balances. UI is build-verified; interactive browser review remains in QUALITY-001 UAT. Reservation lifecycle is part of SALES-002 (dependencies: SALES-001, INV-006, ARCH-001), not a separate inventory task.

### INV-009: Reorder rules and alerts

**Files/modules affected:** `apps/api/src/inventory/reordering/`, `apps/web/src/features/inventory/reordering/`, inventory schema and scheduler.
Description: Per-warehouse thresholds and a low-stock queue. Priority: P1. Dependencies: INV-006, PROCUREMENT-002. Deliverables: tenant-scoped rules, alert history, list APIs/UI and scheduled evaluation. Acceptance: formula visible, no duplicate alerts, no automatic PO submission. Tests: formula/cadence/tenant job tests. Status: COMPLETED (2026-11-22). Dependencies INV-006 and PROCUREMENT-002 are complete. Isolated PostgreSQL tests verified formula, current-alert uniqueness, concurrent evaluation and lifecycle transitions; scheduler tests verify interval, non-overlap and cleanup. Authenticated HTTP verified evaluation and suggested quantity; UI routes are build-verified. Five-minute wall-clock execution and interactive browser workflow remain broader UAT gaps.

Implementation update (2026-11-09; scheduler test added 2026-11-22): Added additive migration `20261108190000_reorder_rules_low_stock`, applied locally after isolated-schema migration/integration success. Rules are unique by organization/product/warehouse; quantities are exact Decimal values and validated against base-unit precision. Availability is `on hand - reserved`; suggested replenishment is `max(target quantity - available quantity, 0)`. Incoming PO and in-transit quantities are explicitly excluded pending a supported/approved projection policy. A per-process five-minute evaluator records OPENED/UPDATED/RESOLVED/REOPENED transitions, with serializable transactions, row locks, bounded retry and one current alert per rule. APIs provide rule list/create/update, history, low-stock list and manual evaluation. Web has `/inventory/reorder-rules`, `/inventory/low-stock`, navigation and dashboard indicators. Isolated PostgreSQL behavior passed. Deterministic scheduler coverage verifies five-minute interval configuration, non-overlap, subsequent pass eligibility and timer cleanup; actual wall-clock cadence and authenticated browser workflows remain broader UAT gaps. INV-009 is COMPLETED (2026-11-22): its recorded integration and lifecycle acceptance criteria passed; interactive UAT is tracked separately under QUALITY-001, not as an unmet task dependency. No PO is created automatically. REPORT-001 was eligible after INV-009 and is now complete.

### INV-010: Barcode-compatible workflows

**Files/modules affected:** apps/web/src/components/barcode/, apps/web/src/features/receiving/, apps/web/src/features/fulfillment/.
Description: Scanner keyboard input, barcode lookup and camera API feasibility for mobile web. Priority: P1. Dependencies: INV-003, PROCUREMENT-003, SALES-003. Deliverables: scan component/spec. Acceptance: same scanned product can be added repeatedly and quantity increments; keyboard operation works. Tests: component/browser workflow tests. Status: COMPLETED (2026-11-23). Implemented a reusable accessible form-based scanner with Enter/button single-submit handling, a sequential queue for rapid scans, status/error announcements, and product/SKU/quantity feedback. Added exact organization-scoped active-product barcode lookup. Wired scans into sales-order creation (add/increment exact base-unit quantities), PO receiving (only matching PO lines; outstanding quantity and unit precision limits; no auto-post), and reserved sales picking (exact product ID; active reservation, unpicked quantity and precision limits; existing pick confirmation and fulfillment still post). Scan handlers discard late lookup results after the active organization/order changes. API tests cover normalized exact tenant lookup, unknown/foreign barcode denial, authentication and OpenAPI registration. Rendered Chrome acceptance on a temporary test page using the actual scanner component passed: Enter processed once; three same-code scans produced quantities 1, 2, 3; rapid scans preserved order; unknown code announced an error without changing quantity; scanner recovered after the error and refocused; submit event was default-prevented. `npm test` passed 52 API/shared and 2 web tests (2 opt-in DB suites skipped in the default run); explicit inventory PostgreSQL integration passed 13/13 with no skips; typecheck, lint, format, Prisma validation/status and production build passed. The authenticated sales-order, PO-receiving and picking pages were source-reviewed but not exercised end-to-end in Chrome; retain broader manual workflow UAT under QUALITY-001. Camera feasibility research: the Barcode Detection API is experimental/limited availability and requires a secure context; iOS Safari support is not dependable. Camera workflow stays deferred; manual/USB/Bluetooth keyboard input remains the fallback. Note: SALES-003 no longer lists INV-010 as a prerequisite because INV-010 itself depends on SALES-003; the prior graph contained a cycle.

## Phase 7: procurement

### PROCUREMENT-001: Supplier directory

**Files/modules affected:** apps/api/src/procurement/, apps/web/src/features/procurement/, Prisma procurement schema.
Description: Supplier CRUD/search/contact/terms. Priority: P0. Dependencies: FOUNDATION-009. Deliverables: model/API/UI. Acceptance: tenant scope and referenced supplier archive rules. Tests: CRUD/auth tests. Status: COMPLETED (2026-11-22). Authenticated HTTP and isolated PostgreSQL integration verified supplier lifecycle, uniqueness, search, tenant denial, audit, validation and rejection of archived supplier use in a PO. Supplier UI is build-verified; interactive browser UAT remains in QUALITY-001.

### PROCUREMENT-002: Purchase order lifecycle

**Files/modules affected:** apps/api/src/procurement/, apps/web/src/features/procurement/, Prisma procurement schema.
Description: Draft/submit/cancel with line prices, expected date and destination. Priority: P0. Dependencies: PROCUREMENT-001, INV-003. Deliverables: PO model/API/UI. Acceptance: valid state transitions, totals are Decimal and no stock posts before receipt. Tests: state/permission/tenant tests. Status: COMPLETED (2026-11-22). Isolated PostgreSQL and authenticated HTTP workflows verified draft creation/submission, Decimal totals, tenant/warehouse scope, invalid transitions, and no stock movement before receiving. UI is build-verified; browser interactions are tracked in QUALITY-001 UAT.

### PROCUREMENT-003: Goods receiving and partial deliveries

**Files/modules affected:** apps/api/src/procurement/, apps/web/src/features/procurement/, Prisma procurement schema.
Description: Post one or more receipts, quantities/date/UoM, update outstanding PO line. Priority: P0. Dependencies: PROCUREMENT-002, INV-006. Deliverables: receipt API/UI. Acceptance: duplicate receive idempotent; cannot over-receive unless approved policy; movement atomic with receipt status. Tests: partial, duplicate, concurrency, rollback. Status: COMPLETED (2026-11-22). Isolated PostgreSQL and authenticated HTTP workflows verified partial then full receiving, same-key replay returning the same receipt without duplicate movements, over-receive prevention, atomic status/ledger/balance/audit/outbox updates, and final reconciliation. UI is build-verified; browser workflow is a QUALITY-001 UAT gap.

### PROCUREMENT-004: Supplier payment records

**Files/modules affected:** apps/api/src/procurement/, apps/web/src/features/procurement/, Prisma procurement schema.
Description: Record payable/payment evidence and balances. Priority: P2. Dependencies: PROCUREMENT-002. Deliverables: finance record model/API. Acceptance: allocations reconcile and cannot silently erase posted payment. Tests: allocation/Decimal/audit tests. Status: NOT_STARTED.

## Phase 8: sales

### SALES-001: Customer directory

**Files/modules affected:** apps/api/src/sales/, apps/web/src/features/sales/, Prisma sales schema.
Description: Customer records, addresses and terms. Priority: P0. Dependencies: FOUNDATION-009. Deliverables: model/API/UI. Acceptance: tenant scope and archive constraints. Tests: CRUD/access tests. Status: COMPLETED (2026-11-22). Authenticated HTTP and isolated PostgreSQL integration verified customer lifecycle, tenant scope, uniqueness/audit, and rejection of archived customer use in sales orders. UI is build-verified; interactive browser UAT remains in QUALITY-001.

### SALES-002: Sales order and reservation lifecycle

**Files/modules affected:** apps/api/src/sales/, apps/web/src/features/sales/, Prisma sales schema.
Description: Draft/confirm/cancel, lines, pricing snapshots and inventory reservations. Priority: P0. Dependencies: SALES-001, INV-006, ARCH-001. Deliverables: API/model/UI. Acceptance: policy prevents oversell under race; cancellation releases reservation once. Tests: two simultaneous last-unit orders, state transitions, tenant scope. Status: COMPLETED (2026-11-08). Added tenant-composite order/line/numbering/reservation/history schema and additive migration `20261108120000_sales_orders_reservations`; migration applied locally without reset or deletion. Implemented draft create/edit, tenant/warehouse-scoped list/search/filter/pagination/detail/audit, exact Decimal totals and unit conversion snapshots, idempotent confirm/cancel, reservation reconciliation, and responsive register/create/edit/detail workflows. Confirmation locks inventory in stable order and uses `InventoryPostingService` reservation deltas; on-hand remains unchanged. Isolated PostgreSQL tests verify exact totals, tenant denial, insufficient stock, idempotent confirmation, cancellation release/replay, competing last-stock confirmations and reconciliation. Browser interaction was unavailable, so the UI is build/typecheck verified rather than manually browser verified; this limitation is not an unmet SALES-002 backend acceptance criterion.

### SALES-003: Pick and partial fulfillment

**Files/modules affected:** apps/api/src/sales/, apps/web/src/features/sales/, Prisma sales schema.
Description: Pick/fulfill quantities; preserve backorder; commit stock outflow. Priority: P0. Dependencies: SALES-002. Deliverables: fulfillment records and workflow. Acceptance: shipped <= picked <= ordered; movements exactly once. Tests: partial, retry, rollback, authorization. Status: COMPLETED (2026-11-22). Isolated PostgreSQL and authenticated HTTP workflows verified confirmation, multiple partial picks, partial/multiple fulfillment, retry idempotency, rollback, tenant/warehouse denial, `fulfilled <= picked <= ordered`, and reservation/balance/ledger reconciliation. Sales UI is build-verified; interactive browser workflow remains for QUALITY-001 UAT.

### SALES-004: Invoice and payment records

**Files/modules affected:** apps/api/src/sales/, apps/web/src/features/sales/, Prisma sales schema.
Description: Invoice numbering/rendering and manual full/partial/multiple payment allocations. Priority: P0. Dependencies: SALES-003 and owner approval DEC-010 (satisfied 2026-11-24). Deliverables: invoice/payment APIs and printable PDF. Acceptance: totals and balances use Decimal; issued records are immutable; paid amount cannot exceed due without an approved credit workflow. Tests: numbering concurrency, rounding/allocation/idempotency/audit/tenant tests and inventory non-mutation. Status: IN_PROGRESS (2026-11-28). Invoice/tax APIs, services, transactional issuance/payment/reversal, exact Decimal calculations, scoped idempotency, audit events, database constraints/triggers, PDF and UIs are implemented. Migration `20261124120000_sales_invoices_payments` is locally applied (migration preflight READY). Explicit isolated PostgreSQL SALES-004 cases passed in the full opt-in run; standalone PDF browser capture/payment/reversal/customer balance/inventory non-mutation remains unverified. Latest preflight reports services ready but configured account is not an active OWNER/member of the exact QA organization. No finance browser test ran and no records changed. No statutory compliance claim; accountant/legal review remains a production gate.

### SALES-005: Returns and credits

**Files/modules affected:** apps/api/src/sales/, apps/web/src/features/sales/, Prisma sales schema.
Description: Return inspection/restock/discard and refund/credit documents. Priority: P2. Dependencies: SALES-003, SALES-004, INV-006. Deliverables: returns workflow. Acceptance: reversal movement and credit link to original sale. Tests: returns after partial fulfillment/payment. Status: NOT_STARTED.

## Phase 9: reporting

### REPORT-001: Inventory and movement reports

**Files/modules affected:** apps/api/src/reporting/, apps/web/src/features/reports/, worker exports.
Description: Stock summary, movement, valuation and low-stock reports. Priority: P0. Dependencies: INV-006, INV-009. Deliverables: query APIs/screens/export. Acceptance: tenant/location scoped, report totals reconcile to ledger cutoff. Tests: fixture reconciliation/performance. Status: COMPLETED (2026-11-23). Implemented tenant- and warehouse-scoped summary, movement, weighted-average valuation and low-stock report APIs/UI; historical valuation rebuilds quantity and moving average from immutable movements, with reservation history for cutoff availability. PostgreSQL fixture verified historical/current WAC, quantities, reservations, values, low-stock count, movement filters, tenant denial and granted/ungranted warehouse scope. API smoke verifies unauthenticated denial and OpenAPI routes. Typecheck, lint, format, default tests and production build passed; the report integration suite passed 13/13 with no skips. UI is build-verified, not browser-verified. No migration was needed; local status is 19/19.

### REPORT-002: Purchase and sales reports/dashboard

**Files/modules affected:** apps/api/src/reporting/, apps/web/src/features/reports/, worker exports.
Description: KPIs and purchase/sales summaries by date, branch, status, customer/supplier. Priority: P0. Dependencies: PROCUREMENT-003, SALES-004. Deliverables: report pages. Acceptance: documented metric definitions and stable filters. Tests: report fixtures/query scope. Status: IN_PROGRESS (2026-11-24). Organization/warehouse/branch-scoped summaries, trends, aging, paginated performance APIs, currency-separated product rows, and four report CSV exports are implemented. A manifest-scoped report browser test covers supported filters and eight CSV/API exact reconciliations; one test is discoverable but has not executed. The opt-in isolated PostgreSQL suite passes report/export integration and stable two-page movement pagination with repeatable page-one ordering, distinct rows, preserved count and no gaps/duplicates. Latest preflight found service/migration checks READY but failed active QA OWNER membership. Remaining: execute UI/CSV suite and multi-page UI; role, tenant, warehouse and branch denial/revocation; representative EXPLAIN ANALYZE; satisfy SALES-004 and PROCUREMENT-003 dependencies. Do not mark complete until all gates pass.

### REPORT-003: Async CSV export

**Files/modules affected:** apps/api/src/reporting/, apps/web/src/features/reports/, worker exports.
Description: Queue scoped report exports and securely serve expiring download. Priority: P1. Dependencies: FOUNDATION-002, REPORT-001. Deliverables: export job. Acceptance: formula injection neutralized, tenant access checked at download, retry-safe. Tests: job failure/retry/access tests. Status: COMPLETED (2026-11-23). Additive `report_exports` migration is applied (20/20). BullMQ/S3Mock isolated PostgreSQL integration generated and service-authenticated-downloaded Summary, Movements, Valuation and Low Stock CSVs; verified movement direction and API ordering across two warehouses, current and historical WAC/decimal output, separate NGN/USD totals, low-stock thresholds/suggestion, CSV row counts, transient upload retry (2 attempts), expiry object deletion, and expired download denial. Existing focused tests cover idempotency/conflicting payload, tenant/warehouse/revoked requester denial, retry/terminal failure, formula injection, and bounded paging. `npm test` passed (51 pass, 0 fail; 2 opt-in PostgreSQL suites skipped in that invocation); separately ran both opt-in suites: inventory/report 13/13 and auth/organization 10/10. Organization listing is membership-only by implementation and the opt-in database test verifies Business A sees only its own organization. Typecheck, lint, format, Prisma validation, migration status and production build passed. HTTP controller download headers and interactive Reports UI remain covered by source/API contract checks and build, not browser UAT; performance benchmark remains a broader hardening gap, not a blocker for this task's stated criteria. No public storage URL is returned; download is streamed privately.

## Phase 10: quality and release

### QUALITY-001: End-to-end operational workflow

**Files/modules affected:** tests/e2e/, tests/security/, docs/operations/.
Description: Test receive → stock → transfer → sale → fulfill/payment → report. Priority: P0. Dependencies: report and workflow tasks. Deliverables: E2E suite. Acceptance: deterministic scenario and audit/ledger reconciliation. Tests: named E2E scenario. Status: IN_PROGRESS (2026-11-28). Added the separate zero-opening-stock `operational-browser` master-data scenario, fixture assertions, actual UI test for PO 60/40 receiving, 30-unit transfer with 10/20 receipts, sales reservation, two pick/fulfill actions (8/12), and exact PostgreSQL movement/balance reconciliation. `qa:e2e:operations -- --list` discovers one test. QA tests pass 33/33; isolated PostgreSQL application suites passed 89/89 with no skips; default app tests passed 62 API/shared and 4 web (3 opt-in suites skipped). Current preflight has API/database/Redis/S3/frontend/migrations READY but OWNER membership/authentication FAILS. No scenario or business data was created; browser workflows remain unexecuted. Automatic recovery of partial browser mutations, financial/report integration on the same controlled fixture, authorization/browser denial matrix and complete report reconciliation are still gaps. SALES-004/REPORT-002 remain open; count stays 30/47.

### QUALITY-002: Security and tenant isolation review

**Files/modules affected:** tests/e2e/, tests/security/, docs/operations/.
Description: Threat review, cross-tenant tests, dependency scan, authorization audit. Priority: P0. Dependencies: all core modules. Deliverables: report and resolved findings. Acceptance: no unresolved critical/high findings before pilot. Tests: security suite. Status: IN_PROGRESS (2026-11-29). Existing auth/session, tenant context, RBAC, warehouse grants, organization/membership/invitation, domain, export worker, raw SQL, environment and logging controls remain source-reviewed. Explicit trusted proxies default to none and untrusted XFF is HTTP-tested. All seven auth operations use shared atomic Redis limits; local multi-API tests pass 2/2. Added authenticated business-operation user/organization policies for invitation creation, two import previews, export creation and export retry. Five focused guard/policy tests pass; a real Redis test exercises atomic shared organization limits across independent stores. Same-client Redis restart/recovery test passes 1/1 against disposable nonpersistent Redis. Implemented Next 16 nonce CSP with production report-only default, enforce mode, per-request replacement, no-store HTML and distinct Swagger policy. Public CSP Playwright passed 2/2 in both enforce and report-only modes; no authenticated pages or API-dependent downloads were exercised. API CSP/cache headers are asserted by the API contract test. Final default tests: API/shared 70 pass, 7 opt-in skipped; web 8/8. Three PostgreSQL opt-in suites failed before assertions because the local database is unavailable. Redis recovery passed 1/1; Redis store/two-API/business integrations passed 3/3. `npm run qa:test` 33/33; typecheck, lint, format, env validation, build and diff checks passed. Docker unavailable and PostgreSQL 127.0.0.1:5433 refused connection; current PostgreSQL integration, OWNER preflight and authenticated acceptance remain unverified. `npm audit` current advisory state remains unknown from prior `ENOTFOUND` failure. Still open: production Redis capacity/eviction/alerts (local recovery is covered), import commit protection review, authenticated browser workflows under CSP, direct-API role/membership/warehouse/export revocation coverage, dependency advisories, and deployment-specific trusted proxy validation. No task count change; 30/47. See `docs/security/rate-limiting.md`, `docs/security/content-security-policy.md`, `docs/security/tenant-isolation-review.md`, and `docs/security/authorization-matrix.md`.

### QUALITY-003: Backup/restore and operational runbooks

**Files/modules affected:** tests/e2e/, tests/security/, docs/operations/.
Description: Backup, restore, queue recovery and incident guide. Priority: P0. Dependencies: FOUNDATION-002, FOUNDATION-005. Deliverables: measured restore drill/runbook. Acceptance: restore RPO/RTO targets demonstrated. Tests: restore rehearsal. Status: IN_PROGRESS (2026-11-30). Existing safe custom-format PostgreSQL backup/restore scripts remain; they refuse backup overwrite, validate archive/checksum, reject source/non-empty restore targets, and support matching PostgreSQL client through Compose. Historical local PostgreSQL 18 scratch-db restore evidence: 285,871-byte archive; backup and restore each rounded to 1 second; migration status 20/20; 18 organizations and 36 stock movements restored. Historical opt-in PostgreSQL/Redis/S3Mock recovery drill passed 13/13, including worker restart, durable pending export dispatch and generated-object recovery. This session added manual backup orchestration, per-backup AES-256-GCM envelope encryption, local/AWS KMS key providers, signed versioned manifests, local/S3 storage, artifact re-download verification, interrupted manifest recovery, authenticated verification, isolated restore/reconciliation, status and retention dry-run commands. `npm run backup:test` passed 8/8; full default tests, QA tests, typecheck, lint, formatting, Prisma/env validation and production build passed (see current checkpoint). **This session did not execute an actual backup/restore:** Docker executable/daemon was unavailable and PostgreSQL/Redis/S3 endpoints were unreachable; explicit PostgreSQL integration suites failed before assertions. No schedule is activated. RPO/RTO, retention, residency/region, independent recovery account and production key/ IAM policy remain unapproved or unverified. Local deletion is not guaranteed physical erasure. Keep IN_PROGRESS; do not count this task complete until a live encrypted backup/restore drill, approved targets and recovery-scope checks succeed.

### RELEASE-001: Pilot deployment and user acceptance

**Files/modules affected:** deployment configuration, docs/operations/, pilot feedback backlog.
Description: Deploy isolated pilot and validate actual user workflows/device/network. Priority: P0. Dependencies: QUALITY-001–003, PROD-002. Deliverables: pilot checklist and feedback backlog. Acceptance: named pilot users sign off on workflows; no unresolved data integrity issue. Tests: UAT. Status: NOT_STARTED.

### RELEASE-002: Production readiness and launch

**Files/modules affected:** deployment configuration, docs/operations/, pilot feedback backlog.
Description: Legal/accounting review, support/privacy/incident processes, subscription and production monitoring. Priority: P0. Dependencies: RELEASE-001. Deliverables: production runbook and release approval. Acceptance: owner approval and all release gates met. Tests: deployment/recovery/security signoff. Status: NOT_STARTED.

## Phase 11–12: later roadmap

### P2-001: Traceability, returns and approvals

**Files/modules affected:** apps/api/src/inventory/traceability/, apps/api/src/sales/returns/, apps/api/src/procurement/approvals/.
Description: Add approved lot/serial/expiry, returns, PO approvals and enhanced costing. Priority: P2. Dependencies: RELEASE-001, PROD-001. Affected inventory/procurement/sales. Deliverables: chosen vertical slice. Acceptance: selected workflow has approved domain rules, traceable ledger postings and role-scoped UI. Tests: define unit, transaction, tenant-isolation and workflow cases after selecting the vertical slice. Status: NOT_STARTED.

### P2-002: Accounting and local payment integrations

**Files/modules affected:** apps/api/src/integrations/accounting/, apps/api/src/integrations/payments/, outbox workers.
Description: Build outbox-based connector(s) selected by pilot/customer demand. Priority: P2. Dependencies: P2-001, RELEASE-001. Deliverables: connector with sync dashboard/replay. Acceptance: idempotent, reconcilable and operator-visible failures. Tests: sandbox integration/replay. Status: NOT_STARTED.

### P2-003: E-commerce/shipping integrations

**Files/modules affected:** apps/api/src/integrations/ecommerce/, apps/api/src/integrations/shipping/, outbox workers.
Description: Integrate prioritized storefronts/carriers. Priority: P2. Dependencies: P2-002. Deliverables: connector(s). Acceptance: inventory/order conflict policy explicit. Tests: contract/replay/rate-limit tests. Status: NOT_STARTED.

### P3-001: Manufacturing BOM and work orders

**Files/modules affected:** apps/api/src/manufacturing/, apps/web/src/features/manufacturing/, Prisma BOM/work-order schema.
Description: Component issue, build/complete, labor/material costing. Priority: P3. Dependencies: P2 traceability, stable ledger. Deliverables: approved BOM/work-order entities, APIs and operator workflow. Acceptance: BOM quantities and completed output reconcile. Tests: unit and transaction coverage for component issue, output, scrap and reversal. Status: NOT_STARTED.

### P3-002: B2B customer portal

**Files/modules affected:** apps/api/src/portal/, apps/web/src/app/portal/, customer authorization policies.
Description: Customer identity, authorized catalog/prices, cart/order submission. Priority: P3. Dependencies: Sales, auth hardening, pricing rules. Deliverables: customer portal identity, catalog/order UI and scoped API. Acceptance: customer cannot access another customer's terms/orders. Tests: portal isolation and order tests. Status: NOT_STARTED.

### P3-003: Offline/mobile workflow

**Files/modules affected:** apps/web/src/features/mobile-sync/, apps/api/src/sync/, offline conflict/idempotency services.
Description: Evaluate queued mobile receive/count/pick and conflict resolution. Priority: P3. Dependencies: stable API/inventory events. Deliverables: approved offline command protocol, sync UI and conflict-resolution flow. Acceptance: sync is idempotent and conflicts are visible. Tests: duplicate, out-of-order and replayed command tests across network recovery. Status: NOT_STARTED.
