# HTTP security headers

The Nest API sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`, and `Cross-Origin-Resource-Policy: same-origin`. Next.js emits the same baseline headers. HSTS is added only in production, with `max-age=31536000; includeSubDomains`.

The API CORS allowlist is the configured `WEB_ORIGIN` with credentials; it does not allow arbitrary origins. Authenticated invoice PDF and report CSV download responses set `Cache-Control: private, no-store`.

**CSP is not currently configured.** Next dynamic rendering and Swagger behavior need a nonce/report-only design and browser validation. Do not treat the existing header baseline as a CSP or complete production security policy. API contract tests verify the API response header values; Next headers are build-configured but not browser-verified in the current checkpoint.
