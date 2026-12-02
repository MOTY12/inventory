# Pending work

**Updated:** 2026-11-30 (Africa/Lagos). Current environment evidence is in `docs/progress/current-state.md` and `docs/progress/next-session.md`; older snapshots below are historical.

## Latest checkpoint — QUALITY-003

- **QUALITY-003 — IN_PROGRESS:** Added manual encrypted backup orchestration, authenticated manifests, local/S3 storage, interrupted-manifest recovery, verification, isolated restore/reconciliation, status and retention dry-run. `npm run backup:test` passes 8/8. This new path was not exercised against PostgreSQL/S3/KMS. Docker executable/daemon is unavailable; PostgreSQL 18 at 5433, API/web, Redis and S3Mock could not be reached. No task count change (**30/47**). Approval still required for RPO/RTO, frequency, retention, region/residency, independent recovery account and schedule. Exact next verification is at the top of `next-session.md`.

This summary is subordinate to the task ledger in `docs/implementation/task-breakdown.md`.

## Current implementation

- **QUALITY-001 — IN_PROGRESS:** Added a zero-opening-stock `operational-browser` manifest scenario, fixture validation, operations Playwright test for PO receipts → transfer → sales reservation/picking/fulfillment, and exact-decimal persisted ledger/balance reconciliation. QA tests pass **33/33**; finance/report/operations each discover one browser test. None have executed. Explicit isolated PostgreSQL tests passed 89/89. Latest preflight has infrastructure READY but rejects configured QA OWNER membership/authentication. No fixture or business data changed. Financial/report acceptance on the same controlled fixture, authorization/revocation, browser execution and automatic partial-mutation recovery remain open.
- **REPORT-003 — COMPLETED:** All four CSV exports, queue/storage integration, service-authenticated downloads, multi-warehouse movement ordering, historical/current WAC, NGN/USD separation, low-stock values, transient retry, expiry object deletion and expired-download denial passed isolated tests. See task ledger and next-session checkpoint.

## Current next-stage work

- **QUALITY-002 — IN_PROGRESS:** Auth Redis limits and trusted proxies remain implemented. Added invitation, import-preview and report-export/retry user+organization policies; controlled Redis same-client recovery passes 1/1 and Redis store/two-API/business integrations pass 3/3. Added Next 16 nonce CSP, production report-only/enforce modes and route-specific Swagger policy; public browser acceptance passed 2/2 in each mode. Final default application suite passed: API/shared 70 pass, 7 opt-in skips; web 8/8. Explicit PostgreSQL integrations failed 3/3 before assertions because PostgreSQL is unavailable and Docker cannot connect; authenticated business endpoint/revocation tests remain unverified. Production Redis capacity/alerts, authenticated browser flows under CSP, configured production proxy, audit advisory disposition and broad authorization matrix remain open. Do not complete task.

- **QUALITY-003 — IN_PROGRESS:** Dependencies FOUNDATION-002 and FOUNDATION-005 are complete. PostgreSQL restore, queue worker termination/restart, durable pending-job dispatch, private-prefix object backup, missing-object behavior and checksum-verified restore drills passed locally. Runbook includes database/queue/object recovery and incident steps. Measured timings are documented; production off-host encrypted recovery configuration has not been drilled, and owner-approved RPO/RTO/retention/residency/key policy remain open.
- **SALES-004 — IN_PROGRESS:** DEC-010 policies are owner-approved. Isolated PostgreSQL tests passed as part of 89/89 opt-in run, including invoice issuance, allocations, reversal, tax and inventory non-mutation. Finance Playwright discovers one test but has not run. Current preflight service/migration checks are READY but configured login is not an active OWNER/member of the approved QA organization. No QA invoice/payment was created. Remaining: actual browser PDF/download, payment/reversal, customer balance and inventory non-mutation acceptance.
- **REPORT-002 — IN_PROGRESS:** Summary/trend/aging, paginated detail APIs/UI and four export types are implemented; isolated PostgreSQL report/export tests passed in the opt-in suite. Added regression coverage for stable server-side movement pagination across two pages with no duplicate/missing rows. Report Playwright discovers one test but has not run. Remaining: populated UI/eight CSV download and UI multi-page behavior, role/tenant/warehouse/branch denial and revocation, representative EXPLAIN ANALYZE. REPORT-002 remains dependency-gated by PROCUREMENT-003 and SALES-004. Count remains 30/47.

## Previous verification snapshot (2026-11-28; superseded)

- `npm run qa:test`: 33/33; default `npm test`: 65 API/shared pass, 0 fail, 5 opt-in integration suites skipped; web 6/6. Redis opt-in atomicity/two-API suite: 2/2 passed on a temporary isolated Redis server. Explicit `RUN_POSTGRES_INTEGRATION=1 npm test`: 65 passed, 3 database connection failures, 2 skipped; DB port 5433 refused connections. Typecheck, lint, formatting, environment validation and production build passed. Both npm audit commands failed with ENOTFOUND.
- Finance, reports and operations browser tests remain unexecuted. Preflight previously reported infrastructure/migrations READY but OWNER membership/access FAILED. No fixtures/business records changed. Roadmap remains 30/47.

## Other pending work

- PROD-002: owner validation of target segment, statutory obligations, pricing and limits.
- ARCH-002: approval of RLS and privileged support-access boundaries.
- Production email delivery, production policy calibration, Redis capacity, authenticated CSP/browser acceptance and comprehensive security E2E remain hardening work.
- Registry-backed dependency audit remains unknown; this turn's audit could not reach npm registry, and earlier outputs reported advisories without package-level details.
- Large-export performance benchmark and authenticated browser Reports UAT remain broader hardening/UAT gaps.

Historical 2026-11-25 test evidence follows; it is not the latest check. See `current-state.md` and `next-session.md` for the authoritative current state.

## Environment evidence

- Previous checkpoint (2026-11-28): API readiness and frontend login returned HTTP 200; PostgreSQL/Redis/S3Mock were healthy and Prisma reported 22 migrations applied. At that checkpoint, the configured login was not an active OWNER of the exact QA workspace. This is historical, not evidence about this turn's service availability.
- Current checkpoint (2026-11-28): escalated preflight found API, database/workspace, Redis, S3Mock, frontend and migration status READY, but OWNER membership and authenticated access FAILED. The sandbox-only preflight also reports loopback EPERM. `npm audit` could not resolve registry DNS. See `current-state.md` and `next-session.md` for exact results and resume steps.

# QUALITY-002 remaining verification (updated 2026-11-29)

- CSP and selected business-operation policies are implemented; public CSP browser checks and isolated Redis tests pass. Authenticated CSP browser workflows, PostgreSQL-backed revocation/isolation, and import-commit authorization review remain open.
- Confirm configured production trusted-proxy behavior and Redis capacity/eviction/alerting.
- Retry npm audits when registry connectivity is available; both latest commands failed with `ENOTFOUND`. Current advisories remain unknown.
