# Master implementation plan

## Current phase

**REPORT-001, REPORT-003 and INV-010 delivered; SALES-004, REPORT-002, QUALITY-001–003 remain IN_PROGRESS — updated 2026-11-30.** Completed count remains **30/47**. QUALITY-003 gained manual encrypted backup orchestration with per-backup AES-GCM envelope encryption, authenticated manifests, local/S3 adapters, recovery candidate flow, verify/restore/reconciliation/status and retention dry-run tooling. Synthetic backup tests pass 8/8. Default app tests pass (API/shared 70, 7 skipped; web 8/8), QA harness 33/33, and typecheck, lint, format, env validation, Prisma validation and production build pass. No live encrypted backup or restore ran: Docker executable/daemon is unavailable and configured PostgreSQL/Redis/S3Mock/API/web endpoints could not be reached. Explicit PostgreSQL suites failed before assertions. Production KMS/S3, scheduling, monitoring, RPO/RTO and retention remain unverified/unapproved. npm audit cannot resolve registry DNS; current advisories are unknown. No task count change or data mutation.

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
