# Tenant isolation and security review

**Review date:** 2026-11-29
**Repository:** `develop`; current security slice started at clean HEAD `abd40c6` (changes below are uncommitted)
**Status:** REVIEW IN PROGRESS — implementation controls and isolated tests reviewed; dependency advisory verification remains blocked.

## Scope and threat model

This review considered a shared PostgreSQL schema serving multiple independent organizations. The principal threats are a member changing organization/resource identifiers, a limited employee reaching an ungranted warehouse, a revoked user continuing to use a session, invitation/token replay, a report job or download crossing tenant boundaries, and sensitive values leaking in API errors/logs. The user is authorized by an active organization membership; warehouse visibility is additionally scoped by grants except for OWNER/ADMIN, who have organization-wide warehouse access. No support or platform administrator bypass is assumed.

Reviewed identity/session, organization membership and invitation flows, RBAC and warehouse guards, catalog, locations, inventory, imports, purchasing, sales, reporting/exports, background workers, PostgreSQL constraints/raw SQL, frontend session/workspace handling, environment configuration, Compose configuration, API errors/logging and dependency audit availability. This is a source and automated-test review, not a penetration test, browser UAT, production configuration audit, or compliance assessment.

## Findings and changes

### MEDIUM — baseline browser security response headers absent — FIXED

Before this review, neither the Nest API nor Next.js set baseline anti-sniffing, framing, referrer, cross-origin isolation, or permissions headers. Added these headers to API responses and all Next.js routes. HSTS is emitted only in production. Regression coverage asserts API response headers over HTTP. CSP was intentionally not added: Next.js currently has no nonce mechanism, while Swagger UI has inline behavior; deploy a nonce-aware CSP policy as a separately verified change.

### No confirmed critical/high application authorization defect found in reviewed paths

No cross-tenant or warehouse-grant bypass was reproduced. Tenant context is derived from the verified session's organization claim and rechecked against active membership. Role is loaded from the database, route capability metadata fails closed, and warehouse checks verify both organization ownership and user grants. Tenant-owned domain reads/writes and report SQL are scoped; raw SQL uses Prisma tagged parameters. Composite tenant constraints are present. Export processing rechecks the requester membership/role and saved warehouse scope; download also checks the downloader's current authorized scope. No `PLATFORM_ADMIN` membership role exists in the schema or assignable-role list.

### MEDIUM — implicit client-IP trust configuration — RESOLVED FOR DEFAULT AND LOCAL TRUSTED PROXY CASES (2026-11-28)

Express explicitly trusts no proxy by default. `API_TRUSTED_PROXIES` can list exact IPv4/IPv6 addresses and CIDRs; malformed entries fail startup. The API contract suite proves an untrusted external `X-Forwarded-For` does not override the loopback peer. A two-instance HTTP test with the actual loopback peer allowlisted proves a multi-hop forwarded chain resolves to the same client identity across instances and that this identity is used by the shared Redis limiter. Non-local production proxy behavior remains deployment-specific and unverified.

## Initial review evidence (2026-11-23; historical)

- Initial trusted-proxy implementation checkpoint (superseded by current evidence below): API build/checks passed and loopback permission was required for live contract tests.

- `npm test`: 52 passed, 0 failed, 2 opt-in PostgreSQL suites skipped in the default run; web suite 2 passed, 0 failed. An initial sandbox run hit local `listen EPERM`; rerunning with loopback listener permission passed, including live API response header assertions.
- `RUN_POSTGRES_INTEGRATION=1 node --test apps/api/test/postgres.integration.test.mjs`: 10 passed, 0 failed, 0 skipped. Covered refresh concurrency/reuse, logout/expiry, cross-organization selection and context denial, invitation email binding/one-time use/expiry, deactivated membership, warehouse grants, branch/warehouse tenant isolation and catalog hierarchy.
- `RUN_POSTGRES_INTEGRATION=1 node --test apps/api/test/inventory.postgres.integration.test.mjs`: 13 passed, 0 failed, 0 skipped. Covered product/catalog, CSV imports, suppliers, customers, sales orders/reservations, purchase receiving, immutable movements/balances, stock adjustments, transfers, report scope and export retry/download/expiry. These suites used generated isolated schemas; no database reset or owner data deletion was performed.
- Typecheck, lint, formatting check, production build and Prisma validation passed. Read-only `npx prisma migrate status --config prisma.config.ts` confirms 20 migrations found and the configured `inventory_dev` schema is up to date. No migration was applied this session.
- `npm audit --omit=dev --audit-level=high` could not reach `registry.npmjs.org` (`ENOTFOUND`). Earlier install output recorded 7 lockfile advisories (4 moderate, 3 high) without advisory detail. This review cannot clear those dependency findings; treat them as unverified and resolve them when registry access is restored.
- No authenticated interactive browser review was possible in this session. No production service, live customer database, external scanner, or production infrastructure was tested.

## Remaining risks and decisions

- Dependency advisory details and remediation are pending registry access; this prevents QUALITY-002 closure under its no-unresolved-high acceptance gate.
- Current rate-limiting implementation and limitations are recorded in the dated section below; it covers auth endpoints and has local cross-process evidence, but it is not a production deployment or capacity test.
- CSP is now configured; see the 2026-11-29 section and `content-security-policy.md`. Local public-page acceptance does not cover authenticated operations or production deployment.
- PostgreSQL RLS and privileged support access remain deferred decisions in `docs/progress/decisions.md`; do not add a bypass or assume a support role.
- Production email, TLS/proxy configuration, secret management, object-store IAM, audit alerting, backup encryption/retention, MFA enforcement and Nigerian privacy/compliance review remain deployment/release work.
- INV-010 still lacks real browser/component event acceptance. QUALITY-003 queue and object recovery drills now pass locally (see `docs/operations/backup-restore.md`), but production off-host replication and approved RPO/RTO/retention/residency/key policy remain unverified/open.

## Distributed authentication rate limiting update (2026-11-28)

Implemented Redis atomic sorted-set sliding-window limits for all seven auth operations. Existing per-IP defaults are retained. Registration, login, resend-verification and password recovery add account dimensions whose normalized identifiers are HMAC’d with a configured secret. Keys are environment-namespaced and expire; a Lua script uses Redis server time and unique UUID members. Redis auth/TLS, timeout and retry options are configurable; Redis errors fail closed to HTTP 503, actual limits return 429 plus `Retry-After`. The Next auth request layer presents a retry delay. Structured logs contain policy/dimension or error class only, without key, IP, email or credentials.

Evidence on a temporary nonpersistent local Redis: Redis/store integration and two-API HTTP integration passed **2/2**. Forty concurrent operations across two separate store connections allowed exactly seven; expiry restored allowance; connection failure was bounded. Two actual Nest API processes shared an IP limit; 10 sequential requests were allowed across them, then 30 concurrent requests split between them resulted in exactly 10 requests not rejected and 20 HTTP 429. A trusted loopback peer with a forwarded chain resolved to the same rightmost untrusted client across instances. The API authentication call subsequently reached a deliberately unreachable disposable test database; this test validates limiter behavior, not successful sign-in. Focused auth/rate tests passed 8/8; web retry-message tests 2/2; default app test 65 backend/shared pass, 5 opt-in suites skipped, web 6/6; full API contract 13/13; `npm run qa:test` 33/33; typecheck, lint, formatting and production build passed. Explicit PostgreSQL tests remain blocked (65 passed, 3 failed due connection refused 5433, 2 skipped); no DB writes occurred.

Limits: reconnect-and-resume after Redis recovery is not yet covered. Rate-limit policies are not yet applied to invitations/imports/report-export creation. Per-key entry count and TTL are bounded, but total key cardinality is proportional to distinct active IP/account identifiers; production Redis max-memory/eviction and monitoring must be set with awareness that BullMQ also uses Redis. No production capacity claim. npm registry audits still fail `ENOTFOUND`; advisory risk is unknown. CSP and broader authorization/revocation matrix remain outstanding, so QUALITY-002 stays IN_PROGRESS.

## Distributed recovery, business abuse controls and CSP update (2026-11-29)

- Added five configurable business policies for invitation creation, product/opening-balance import previews, report export creation, and export retry. `BusinessRateLimitGuard` runs after route access-token, active membership, and capability checks, uses HMAC’d verified user/organization IDs, reuses the existing Redis store, returns generic 429 plus `Retry-After`, and fails closed with 503. Export polling and ordinary CRUD are unaffected. This is abuse protection, not a billing quota.
- Added a controlled Redis restart test using one limiter client and a disposable Redis instance with persistence disabled; it proves bounded failure, reconnection, and post-recovery atomic enforcement. The existing store/multi-process Redis tests passed against a separate disposable nonpersistent server. No shared Redis was stopped or flushed.
- Added Next 16 proxy nonce CSP, report-only/enforce modes, per-request no-store HTML, exact optional API-origin allowance, and a separate Nest Swagger CSP. Production defaults to report-only and refuses `off`; no enforcement claim is made for production. All app routes now render dynamically to generate nonce-bearing HTML. The single inline-style reports bar was converted to SVG so application pages require no unsafe-inline style exception. Swagger retains inline-style allowance only on its route because the installed Swagger HTML embeds styles.
- CSP browser acceptance against the local production build passed **2/2** in enforcement mode and **2/2** in report-only mode. Public login, register navigation and forgot-password pages hydrated without CSP violations; unique server nonces replaced client nonce/policy attempts; no-store was present; a controlled inline script was blocked in enforce and reported/executed in report-only. API calls to port 4000 failed because API was not running; authenticated page and business workflow CSP acceptance remains unverified.
- Focused business limiter tests passed **5/5**; auth/rate focused tests passed **8/8**; default `npm test` passed **70**, failed **0**, skipped **6** (3 PostgreSQL suites, 3 Redis opt-in suites); web tests passed **8/8**. QA harness **33/33**, typecheck, lint, env validation, format check, and full build passed. Redis recovery test passed **1/1**; existing Redis store and two-process tests passed **2/2**. Docker daemon unavailable and PostgreSQL at port 5433 refused connections; PostgreSQL-enabled acceptance was not rerun successfully.
- `npm audit` remains blocked by registry DNS in the prior checkpoint; current advisory data remains unknown. Authorization matrix, immediate access revocation integration, Redis production capacity/alerts, and configured production proxy acceptance remain open. QUALITY-002 stays IN_PROGRESS; roadmap count stays **30/47**.

## Prior review follow-up (historical; see latest Redis section below)

1. Re-run `npm audit --omit=dev --audit-level=high` once registry access is available; inspect advisory details and apply only compatible fixes with tests.
2. Keep QUALITY-002 IN_PROGRESS until dependency risk is resolved or explicitly dispositioned and the no-critical/high pilot gate is evidenced.
3. Add/execute barcode component interaction coverage for real Enter and repeat-scan behavior. Keep QUALITY-003 open until production recovery configuration and owner-approved RPO/RTO/retention requirements are demonstrated.
