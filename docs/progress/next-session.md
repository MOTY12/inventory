# Next session — continue QUALITY-002 security hardening

Updated: 2026-11-28 (Africa/Lagos)

## Latest security checkpoint

- Starting HEAD: `72db196` on `develop`, clean worktree at entry. Current source/docs edits are uncommitted; do not discard or commit them without request.
- `apps/api/src/common/trusted-proxies.ts` adds explicit trusted proxy parsing/validation. `apps/api/src/main.ts` sets Express trust proxy to `false` by default and only trusts configured IP/CIDRs via `API_TRUSTED_PROXIES`. `.env.example`, security architecture docs and DEC-012 were updated.
- Verification: API build and full production build passed; typecheck, lint, format check passed. Focused proxy config test passed. With loopback-enabled execution, full API contract file passed 13/13, including a live spoofed `X-Forwarded-For` test. Full `npm test` exited 0; its default opt-in PostgreSQL suites are skipped and are not counted as passed. Initial sandbox-only live test failed with EPERM but the permitted rerun passed. Both npm audits were retried and failed with `ENOTFOUND registry.npmjs.org`.
- No DB, migration, credential, membership, QA fixture, browser workflow or business data changes. No task newly completed; 30/47.
- Still outstanding for QUALITY-002: test trusted configured production proxy behavior through HTTP; Redis-shared atomic limits/policies and outage behavior; CSP compatible with Next/Swagger; broad authorization/resource matrix and immediate revocation evidence; current npm audit/advisory disposition. Current audit attempts failed with `ENOTFOUND`.

### Exact next steps for the security phase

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
