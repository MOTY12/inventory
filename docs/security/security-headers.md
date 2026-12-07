# HTTP security headers

The Nest API sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`. Next.js emits the same baseline headers. HSTS is added only in production, with `max-age=31536000; includeSubDomains`.

The API CORS allowlist is the configured `WEB_ORIGIN` with credentials; it does not allow arbitrary origins. API responses use `Cache-Control: private, no-store`; authenticated invoice PDF and report CSV download routes also set it explicitly.

Next.js CSP modes, nonce handling, dynamic rendering/cache trade-off, Swagger-specific policy and browser results are recorded in [content-security-policy.md](content-security-policy.md). Production defaults to report-only, which does not block violations. Enforcement has passed local public-page browser tests but has not been tested against authenticated or live production workflows. Do not treat this as completed production security acceptance.

API contract tests assert the API default CSP, Swagger UI's separate style allowance, no-store caching, and the existing baseline headers. The CSP browser tests run against a local production build in both report-only and enforced modes.
