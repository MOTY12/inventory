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

## Configuration

- `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASSWORD`, `REDIS_TLS`
- `RATE_LIMIT_NAMESPACE` (must be identical for replicas of one environment)
- `RATE_LIMIT_HASH_SECRET` (production must explicitly set a shared random secret of at least 32 characters; local development may fall back to the JWT secret)
- `RATE_LIMIT_REDIS_TIMEOUT_MS`
- `RATE_LIMIT_{REGISTRATION,LOGIN,REFRESH,EMAIL_VERIFICATION,RESEND_VERIFICATION,PASSWORD_RECOVERY,PASSWORD_RESET}_{MAX,WINDOW_MS}`
- `RATE_LIMIT_{REGISTRATION,LOGIN,RESEND_VERIFICATION,PASSWORD_RECOVERY}_ACCOUNT_MAX`
- `API_TRUSTED_PROXIES` (explicit exact proxy IP/CIDRs; blank trusts none)

Configure only controlled reverse proxies. Express resolves `request.ip`; untrusted forwarding headers are ignored. A live test verifies the default no-proxy case and a two-process HTTP test verifies an allowlisted loopback proxy chain is used consistently in Redis keys.

## Verification

- Unit tests cover policy defaults/config validation, HMAC account-key privacy, 429/retry data, and fail-closed 503 mapping.
- Local Redis integration uses a random namespace and owned keys only; it verifies concurrent allowance across two store instances, distinct sorted-set members, recovery after expiry, and a bounded connection failure.
- A separate HTTP acceptance starts two API processes against one isolated temporary Redis instance and verifies that 10 attempts distributed across the processes are allowed and the next is rejected with `Retry-After`.
- No shared Redis keyspace is flushed. CI skips these live Redis/API tests unless `RUN_REDIS_INTEGRATION=1` is explicitly set.

## Remaining

Production Redis memory/eviction and alert configuration must be reviewed with the deployment. Broad expensive-operation rate limiting (imports, invitations and export jobs), live non-local proxy deployment verification, rate-limit metrics, and the broader QUALITY-002 authorization/dependency/CSP gates are not completed by this implementation.
