# Content Security Policy

**Status:** Implemented with report-only production default; local production-build browser tests passed in both report-only and enforcement modes. Production traffic has not been tested.

## Next.js policy and nonce lifecycle

Next.js 16 `src/proxy.ts` generates 18 random bytes per page request using Node's cryptographic random source and Base64-encodes the value. It overwrites inbound `x-nonce` and `Content-Security-Policy` request headers, forwards the generated nonce and policy to Next's renderer, then emits the policy as either `Content-Security-Policy` or `Content-Security-Policy-Report-Only`. Next attaches the nonce to framework-generated scripts during server rendering. A controlled browser test confirms that two responses use different nonces and a client-supplied nonce/policy cannot replace them.

The root layout reads request headers, which makes all App Router pages dynamically rendered. This is required so nonce-bearing HTML is generated per request and cannot be reused with a stale nonce. CSP HTML responses are `private, no-store`; static assets bypass the proxy matcher and retain normal asset caching. This increases server rendering work and removes static HTML caching for application routes. The production build currently renders all 38 app routes dynamically as a result.

## Modes

`CSP_MODE` accepts `off`, `report-only`, or `enforce`.

- Local development defaults to `off` so Next's development/HMR runtime remains usable. `off` is rejected when `NODE_ENV=production`.
- Production defaults to `report-only` if no mode is explicitly set. Report-only records browser violations but does not block scripts or other resources.
- Set `CSP_MODE=enforce` only after validating the deployed origin, API route, rendering, download and browser workflows. No deployment was changed in this work.

The local `.env.example` uses `off`. Override it with `CSP_MODE=enforce` or `report-only` when starting a local production build for browser acceptance. Mode parsing and production-off behavior have unit coverage.

## Directives

The Next policy is constructed in code rather than copied as a static header. It uses `default-src 'self'`, nonce plus `strict-dynamic` for scripts, nonce for styles, same-origin API connectivity, and restrictive `object-src`, `base-uri`, `frame-ancestors`, and `form-action`. Images, fonts and workers are same-origin only; no `data:` or `blob:` source is allowed because the current app does not require them in those directives. `NEXT_PUBLIC_API_URL`, when absolute, adds only that exact origin to `connect-src`; the default `/api/v1` rewrite remains same-origin. The only dynamic style attribute in the reports UI was replaced by an SVG bar with a numeric presentation attribute.

There is no CSP report collection endpoint or persistent violation store. Inspect browser `securitypolicyviolation` events and browser console during acceptance; the Playwright suite checks public pages for unexpected violations and uses a controlled inline-script probe to verify report-only versus enforce behavior.

## Swagger and API

The Nest API applies `default-src 'none'; base-uri 'none'; frame-ancestors 'none'` to API and JSON responses, along with `Cache-Control: private, no-store`. `/api/docs` and its UI assets receive a separate policy: scripts are same-origin only; styles allow inline styles because Nest Swagger's installed HTML template contains inline `<style>` blocks and SVG style attributes. This exception is limited to the Swagger route and is not used for scripts or app pages. OpenAPI exposure is unchanged from the existing configuration; production documentation access policy remains a deployment/owner review item.

## Browser evidence and limits

`CSP_MODE=enforce ... npm run qa:e2e:csp` passed **2/2** against a local Next production build: login, registration navigation and password recovery rendered/hydrated; no unexpected policy violation was observed; nonce/policy spoofing was overwritten; HTML was non-cacheable; a controlled unauthorized inline script was blocked.

`CSP_MODE=report-only ... npm run qa:e2e:csp` also passed **2/2**: the same public pages rendered and the controlled inline script generated a violation while remaining executable, demonstrating report-only semantics. The API was not running, so this did not verify authenticated dashboard, operational screens, API connectivity, invoices/PDF, exports/CSV or barcode workflows under CSP. Those remain required before production enforcement. Camera access stays disabled; the barcode workflow uses keyboard input.
