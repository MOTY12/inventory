# Master implementation plan

## Current phase

**REPORT-001, REPORT-003 and INV-010 delivered; SALES-004, REPORT-002, QUALITY-001, QUALITY-002/003 remain IN_PROGRESS — updated 2026-11-28.** Completed count remains **30/47**. This session implemented distributed Redis-backed atomic auth limits (with 2/2 live Redis + two-API tests), explicit trusted proxy handling, 429 `Retry-After`, and fail-closed Redis errors. API contract passed 13/13; auth/rate-limit focused tests 8/8; frontend retry tests 2/2; QA harness 33/33; default app suite exited 0 (65 API/shared pass, 5 opt-in suites skipped; web 6/6); typecheck, lint, formatting, env validation and production build passed. Explicit PostgreSQL-enabled suite attempted: 65 pass, 3 fail and 2 skip because DB port 5433 refused connections; Docker daemon is unavailable. npm audit remains unavailable (`ENOTFOUND`); current advisories unknown. CSP, reconnection-after-outage verification, expensive endpoint policies, full authorization/revocation matrix and authenticated browser acceptance remain open. No data changed.

## Phases

0. Research: inspect REA docs/capabilities; review public official inFlow sources; distinguish verified/documented/inferred/unknown. (Draft complete; some direct UI research remains unknown.)
1. Product: interview target users, approve requirements/personas/stories, confirm MVP. (Draft complete; owner validation pending.)
2. Architecture: approve data semantics, transaction/tenant/security/API design. (Draft complete; key policy approvals pending.)
3. Foundation: monorepo, toolchain, Docker, CI, observability, API/web shells.
4. Identity & locations: users, organizations, roles, branches, warehouses.
5. Catalog: SKU, units, categories, products and responsive screens.
6. Inventory engine: movements, balances, adjustments, concurrency, transfers, reorder.
7. Procurement: suppliers, PO, receipt, partial delivery.
8. Sales: customers, order, reservation, fulfillment, invoices/payment records.
9. Reporting: dashboard, exports, purchase/sales/inventory reports.
10. Quality & launch: security/reliability, pilot, legal/accounting review, deployment and operations.
11. Phase 2: approved traceability, returns, integrations and advanced workflow.
12. Phase 3: manufacturing, B2B portal, offline/mobile and broader ecosystem.

## Estimation method and complexity

Relative engineering estimate is **XL** for a production-ready multi-tenant MVP, with 47 discrete tasks across the phases (task ledger). Assuming a small experienced team and user decisions delivered promptly, early delivery planning range is roughly 4–7 months to a controlled pilot and longer for production-grade regional support. This is a planning estimate, not a commitment; user research, compliance and integration decisions can move it materially. Complexity is highest in ledger/reservations/concurrency, tenant isolation, receiving/fulfillment state machines, valuation and migration/recovery.

## Exit gates

Each task's criteria and tests must pass before status COMPLETED. No phase marked shipped based on documentation alone. Product/security/legal decisions and production release gates in `mvp-scope.md` and `acceptance-criteria.md` remain mandatory.
