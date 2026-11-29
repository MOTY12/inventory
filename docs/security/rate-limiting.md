# Authentication rate limiting

**Status:** Redis-backed implementation and local integration tests are in place; production rollout requirements remain.

## Design

The API uses a Redis sorted-set sliding window. A Lua script reads Redis server time, removes expired entries, counts active requests, and atomically either rejects or adds a unique UUID member and sets a key TTL. This keeps the existing 60-second rolling-window behavior and shares allowance across API processes. Accepted requests only are added; an account-dimension rejection can still consume the preceding IP allowance, which is intentionally conservative.

Each auth request is checked against its IP dimension. Registration, login, password recovery, and verification resend also check an account dimension. Email/IP values are HMAC-SHA-256 digested before key construction; no raw email, token, or IP is stored in Redis or logged. Redis keys use the fixed policy and dimension identifiers plus a configured 1–32 character namespace. No client-supplied key fragments are used.

## Default policies

All windows default to 60 seconds. IP allowances retain the previous behavior. Account allowances are additional limits and use a separate counter.

| Endpoint            | IP requests | Account requests |
| ------------------- | ----------: | ---------------: |
| Registration        |          10 |               10 |
| Login               |          10 |               30 |
| Refresh             |          10 |                — |
| Email verification  |           5 |                — |
| Resend verification |          10 |               30 |
| Password recovery   |           5 |               30 |
| Password reset      |           5 |                — |

Per-policy `RATE_LIMIT_<POLICY>_MAX`, `_WINDOW_MS`, and, where applicable, `_ACCOUNT_MAX` variables may override defaults. Maxima and windows are validated at API startup; windows are limited to 1,000–3,600,000 ms. Existing refresh allowance remains 10 per minute; the shared-IP operational effect requires deployment observation before changing it.

## Redis and outage behavior

One ioredis connection is created for the module and closed on shutdown. It uses the existing host/port/password configuration, optional username and TLS, a 500 ms default connect/command timeout (configurable 50–2,000 ms), one retry per command, and a capped reconnect backoff. Redis failures fail closed for rate-limited auth endpoints with HTTP 503 / `RATE_LIMIT_UNAVAILABLE`; they are not mislabeled as 429. Logout is not dependent on Redis and remains available. The API logs structured policy/error-name events without keys or credentials. Rate-limit rejection logs include only policy and dimension, not the identifier.

Rejected requests receive HTTP 429, the existing `RATE_LIMITED` envelope, and `Retry-After` computed from the oldest active Redis timestamp. The frontend displays the server delay. Account responses remain generic and the limiter runs before account lookup.

Sorted sets retain at most the configured accepted allowance per active dimension key and each key expires after its window. Total key cardinality is proportional to distinct active IP/account dimensions during a window; production Redis must have an operator-set memory limit and monitored eviction policy compatible with BullMQ. The application does not issue `FLUSH*` or change server-wide memory settings. No production capacity guarantee is claimed.

The limiter reconnects through the same ioredis client after a local Redis process restarts. A gated test starts a disposable server with RDB and AOF persistence disabled, proves a successful request, stops it, verifies a bounded rejection while Redis is down, restarts it at the same loopback port, and proves the existing client resumes. It then drives 30 concurrent commands and observes the configured accepted count exactly. Counters are not expected to survive the restart because persistence is disabled in that test. The test never attaches to or stops the configured shared development Redis.

## Authenticated business-operation policies

The same atomic store and error handling also protect these operations. After current access-token, active-membership and route-capability guards succeed, a route guard consumes HMAC’d authenticated user and active-organization dimensions. IDs are derived from verified request context; body/header organization IDs are not used. User limits span that user's organizations; organization limits are shared by members. No IP or raw account identifier is included in these Redis keys. A failed Redis check returns 503 before the controller runs, so a blocked request cannot enqueue an export or begin file parsing.

| Operation                   | User requests/window | Organization requests/window |
| --------------------------- | -------------------: | ---------------------------: |
| Invitation creation         |               10/min |                       30/min |
| Product CSV preview         |                5/min |                       10/min |
| Opening-balance CSV preview |                5/min |                       10/min |
| Report export creation      |                5/min |                       15/min |
| Report export retry         |               10/min |                       30/min |

These are configurable safety defaults, not subscription quotas or validated production traffic commitments. Review them against workload and abuse telemetry before pilot. Ordinary export status polling and CRUD are not limited by this business limiter. Import commits continue to rely on existing idempotency and authorization behavior; no new processing quota was added there.

## Configuration

- `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASSWORD`, `REDIS_TLS`
- `RATE_LIMIT_NAMESPACE` (must be identical for replicas of one environment)
- `RATE_LIMIT_HASH_SECRET` (production must explicitly set a shared random secret of at least 32 characters; local development may fall back to the JWT secret)
- `RATE_LIMIT_REDIS_TIMEOUT_MS`
- `RATE_LIMIT_{REGISTRATION,LOGIN,REFRESH,EMAIL_VERIFICATION,RESEND_VERIFICATION,PASSWORD_RECOVERY,PASSWORD_RESET}_{MAX,WINDOW_MS}`
- `RATE_LIMIT_{REGISTRATION,LOGIN,RESEND_VERIFICATION,PASSWORD_RECOVERY}_ACCOUNT_MAX`
- `RATE_LIMIT_BUSINESS_{INVITATION_CREATE,PRODUCT_IMPORT_PREVIEW,OPENING_BALANCE_IMPORT_PREVIEW,REPORT_EXPORT_CREATE,REPORT_EXPORT_RETRY}_{USER_MAX,ORGANIZATION_MAX,WINDOW_MS}`
- `API_TRUSTED_PROXIES` (explicit exact proxy IP/CIDRs; blank trusts none)

Configure only controlled reverse proxies. Express resolves `request.ip`; untrusted forwarding headers are ignored. A live test verifies the default no-proxy case and a two-process HTTP test verifies an allowlisted loopback proxy chain is used consistently in Redis keys.

## Verification

- Unit tests cover policy defaults/config validation, HMAC account-key privacy, 429/retry data, and fail-closed 503 mapping.
- Business guard tests cover independent user/organization dimensions, cross-organization user scoping, generic 429/Retry-After behavior, missing-context denial, safe 503 behavior, and attach policy only to the selected expensive mutations. An opt-in Redis test exercises organization-level atomic limits across two independent limiter store clients.
- Local Redis integration uses a random namespace and owned keys only; it verifies concurrent allowance across two store instances, distinct sorted-set members, recovery after expiry, and a bounded connection failure.
- `RUN_REDIS_RECOVERY=1 node --test apps/api/test/rate-limit.recovery.integration.test.mjs` verifies same-client recovery against a disposable nonpersistent Redis server.
- A separate HTTP acceptance starts two API processes against one isolated temporary Redis instance and verifies that 10 attempts distributed across the processes are allowed and the next is rejected with `Retry-After`.
- No shared Redis keyspace is flushed. CI skips these live Redis/API tests unless `RUN_REDIS_INTEGRATION=1` is explicitly set.

## Remaining

Production Redis memory/eviction and alert configuration must be reviewed with the deployment; global distinct-key cardinality remains proportional to active principals and cannot be capped by a per-key window. Import commit, upload-size abuse, live non-local proxy deployment verification, rate-limit metrics, production traffic calibration, and the broader QUALITY-002 authorization/dependency gates are not completed by this implementation. CSP modes and acceptance are recorded in `content-security-policy.md`.
