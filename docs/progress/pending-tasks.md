# Pending work

**Updated:** 2026-11-28 (Africa/Lagos). Current environment evidence is in `docs/progress/current-state.md` and `docs/progress/next-session.md`; older snapshots below are historical.

This summary is subordinate to the task ledger in `docs/implementation/task-breakdown.md`.

## Current implementation

- **QUALITY-001 — IN_PROGRESS:** Added a zero-opening-stock `operational-browser` manifest scenario, fixture validation, operations Playwright test for PO receipts → transfer → sales reservation/picking/fulfillment, and exact-decimal persisted ledger/balance reconciliation. QA tests pass **33/33**; finance/report/operations each discover one browser test. None have executed. Explicit isolated PostgreSQL tests passed 89/89. Latest preflight has infrastructure READY but rejects configured QA OWNER membership/authentication. No fixture or business data changed. Financial/report acceptance on the same controlled fixture, authorization/revocation, browser execution and automatic partial-mutation recovery remain open.
- **REPORT-003 — COMPLETED:** All four CSV exports, queue/storage integration, service-authenticated downloads, multi-warehouse movement ordering, historical/current WAC, NGN/USD separation, low-stock values, transient retry, expiry object deletion and expired-download denial passed isolated tests. See task ledger and next-session checkpoint.

## Current next-stage work

- **QUALITY-002 — IN_PROGRESS:** Security review is documented in `docs/security/tenant-isolation-review.md`; baseline API/Next response headers and an API HTTP regression assertion are added. Earlier isolated PostgreSQL/security suites and code review are documented there. Latest `npm audit --json` attempt failed before receiving registry data (`ENOTFOUND registry.npmjs.org`), so this session could not identify affected packages, advisory IDs, versions or dependency paths. Prior outputs reported advisories without sufficient detail to disposition. No dependency changes were made. Do not mark complete until current advisory risk is inspected and resolved or formally dispositioned.

- **QUALITY-003 — IN_PROGRESS:** Dependencies FOUNDATION-002 and FOUNDATION-005 are complete. PostgreSQL restore, queue worker termination/restart, durable pending-job dispatch, private-prefix object backup, missing-object behavior and checksum-verified restore drills passed locally. Runbook includes database/queue/object recovery and incident steps. Measured timings are documented; production off-host encrypted recovery configuration has not been drilled, and owner-approved RPO/RTO/retention/residency/key policy remain open.
- **SALES-004 — IN_PROGRESS:** DEC-010 policies are owner-approved. Isolated PostgreSQL tests passed as part of 89/89 opt-in run, including invoice issuance, allocations, reversal, tax and inventory non-mutation. Finance Playwright discovers one test but has not run. Current preflight service/migration checks are READY but configured login is not an active OWNER/member of the approved QA organization. No QA invoice/payment was created. Remaining: actual browser PDF/download, payment/reversal, customer balance and inventory non-mutation acceptance.
- **REPORT-002 — IN_PROGRESS:** Summary/trend/aging, paginated detail APIs/UI and four export types are implemented; isolated PostgreSQL report/export tests passed in the opt-in suite. Added regression coverage for stable server-side movement pagination across two pages with no duplicate/missing rows. Report Playwright discovers one test but has not run. Remaining: populated UI/eight CSV download and UI multi-page behavior, role/tenant/warehouse/branch denial and revocation, representative EXPLAIN ANALYZE. REPORT-002 remains dependency-gated by PROCUREMENT-003 and SALES-004. Count remains 30/47.

## Latest verification snapshot (2026-11-28)

- `npm run qa:test`: 33/33; default `npm test`: 62 API/shared + 4 web pass with 3 opt-in suites skipped; explicit opt-in `RUN_POSTGRES_INTEGRATION=1 npm test`: 89/89 backend/shared pass, 0 skipped. Typecheck, lint, format and build (31 routes) pass.
- Finance, reports and operations each discover one browser test; none executed. Escalated preflight has infrastructure/migrations READY but OWNER membership/access FAILED. No fixtures/business records changed. npm audits remain blocked by registry DNS. Roadmap remains 30/47.

## Other pending work

- PROD-002: owner validation of target segment, statutory obligations, pricing and limits.
- ARCH-002: approval of RLS and privileged support-access boundaries.
- Production email delivery, distributed rate limiting and comprehensive browser E2E remain hardening work.
- Registry-backed dependency audit remains unknown; this turn's audit could not reach npm registry, and earlier outputs reported advisories without package-level details.
- Large-export performance benchmark and authenticated browser Reports UAT remain broader hardening/UAT gaps.

Historical 2026-11-25 test evidence follows; it is not the latest check. See `current-state.md` and `next-session.md` for the authoritative current state.

## Environment evidence

- Previous checkpoint (2026-11-28): API readiness and frontend login returned HTTP 200; PostgreSQL/Redis/S3Mock were healthy and Prisma reported 22 migrations applied. At that checkpoint, the configured login was not an active OWNER of the exact QA workspace. This is historical, not evidence about this turn's service availability.
- Current checkpoint (2026-11-28): escalated preflight found API, database/workspace, Redis, S3Mock, frontend and migration status READY, but OWNER membership and authenticated access FAILED. The sandbox-only preflight also reports loopback EPERM. `npm audit` could not resolve registry DNS. See `current-state.md` and `next-session.md` for exact results and resume steps.
# QUALITY-002 additions (2026-11-28)

- Implement shared Redis-backed rate limits for sensitive routes, with atomic cross-instance allowance, isolated tests, configurable per-policy limits, bounded timeout, and documented fail behavior. Current limiter remains per-process.
- Add/report-only CSP compatible with Next dynamic rendering and Swagger; verify browser behavior before enforcing.
- Verify configured trusted-proxy behavior over HTTP. The default/untrusted `X-Forwarded-For` path is now covered by live API test.
- Retry current npm audit when registry connectivity is available; both commands in this session failed with `ENOTFOUND`. Current advisories remain unknown.
