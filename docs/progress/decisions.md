# Decisions log

## Confirmed for planning

- **DEC-001 (2026-10-31):** Start with a TypeScript modular monolith, Next.js + NestJS + PostgreSQL/Prisma; Redis/BullMQ for jobs; Docker/AWS-compatible runtime. Rationale: requested preferred stack and simpler transactional inventory MVP.
- **DEC-002 (2026-10-31):** No application code before owner plan review/approval. Explicit initial task is research/planning only.
- **DEC-003 (2026-10-31):** REA webpage inspection blocked by unreachable default CDP endpoint. Use official public docs and label fallback; do not reconfigure Chrome.
- **DEC-004 (2026-10-31):** PROD-001 is the first eligible incomplete task; prepare an interview protocol but do not fabricate participant evidence or proceed to dependent policy approval without interviews.
- **DEC-005 (2026-10-31):** Owner explicitly authorized implementation based on the existing plan. FOUNDATION-001 may proceed as isolated toolchain scaffolding after DOC-001; unresolved product/security policies remain gates for business-domain implementation. Use npm workspaces for the initial monorepo unless a concrete project constraint appears; this does not change the approved modular-monolith architecture.
- **DEC-006 (2026-10-31):** Owner stated the research/planning phase is complete and authorized implementation. Pre-pilot interviews are deferred to pilot validation; no interview findings are claimed. This closes PROD-001 planning deliverables without claiming interviews occurred.
- **DEC-007 (2026-10-31):** Owner authorized provisional implementation defaults for core behavior: moving weighted-average costing; negative available stock disabled by default; reserve stock when an order is confirmed; immutable stock movement records; email/password with JWT access tokens and rotating refresh sessions; design for MFA but defer enforcement; strict organization isolation and organization-scoped RBAC; cloud-ready configurable region/storage; no fixed production region. These are implementation assumptions, not validated customer requirements. Keep currency/tax, pricing, segment fit, data-residency commitments, MFA enforcement and production security claims subject to validation/review.
- **DEC-008 (2026-10-31):** Begin persistence on the approved PostgreSQL/Prisma architecture. Keep tenant scope explicit in command/query context and enforce composite organization keys/foreign keys; do not introduce a new database or identity provider. Database-level RLS and privileged support access remain deferred for security review; application queries must fail closed and never infer tenant scope from request bodies.
- **DEC-009 (2026-11-01, provisional implementation default):** When a non-admin member with location-management capability creates a warehouse, automatically grant that creator access to the new warehouse only. The API stores the grant in the same transaction as warehouse creation and audit logging. This allows scoped location managers to use what they create without broadening access to other warehouses. It is an implementation default, not a validated business requirement; revisit before pilot if the owner-approval workflow requires a different assignment rule.

## Provisional implementation assumptions (not validated business requirements)

- Moving weighted-average costing, strict no-negative-available default, and reservation on order confirmation per DEC-007.
- Email/password, JWT access and rotating/revocable refresh sessions; MFA designed for but enforcement deferred.
- Organization-scoped data with composite constraints and mandatory tenant context. RLS/support access are deferred review items.
- Configurable deployment region; no production data-residency claim.

## QA implementation decisions

- **DEC-011 (2026-11-28, test-safety implementation choice):** Use a separate `operational-browser` run manifest that prepares only unique masters and verifies zero opening stock. Do not reuse the API `baseline`, which already posts a lifecycle. On browser failure after a mutation, fail closed and inspect authoritative state before retry rather than automatically replaying an ambiguous command. This is a QA recovery limitation, not a business workflow policy; improve resumability only with exact persisted-state recovery.
- **DEC-012 (2026-11-28, security configuration default):** The API trusts no forwarded client-IP headers unless `API_TRUSTED_PROXIES` explicitly lists proxy IPs/CIDRs. This preserves direct/local behavior and prevents arbitrary client-supplied `X-Forwarded-For` from changing the observed IP. Deployment operators must configure only their controlled proxy addresses; no production proxy topology is assumed.
- **DEC-013 (2026-11-28, auth rate-limit implementation choice):** Use Redis Lua + sorted-set sliding windows, matching prior in-process 60-second semantics and using Redis server time for cross-instance consistency. Use HMAC’d IP and normalized account dimensions, automatic key TTL, per-policy configuration and fail-closed 503 when Redis cannot enforce a sensitive auth request. Initial limits preserve existing IP values; supplementary per-account thresholds are higher than the former IP caps for login, resend and recovery (login 30/min; registration 10/min; resend/recovery 30/min) to make targeted temporary lockout less trivial. Every request is counted without changing account/session status, and the counter expires automatically. These configurable values are implementation defaults, not validated business or production traffic requirements. Observe shared-IP effects (especially refresh) before changing policy; Redis memory/eviction remains an operator deployment decision because Redis is shared with BullMQ.

## Open decisions

Remaining material decisions: initial customer segment, product name/branding, pricing/subscription limits, production hosting/data-residency commitments, MFA enforcement, RLS and support access. Statutory invoice fields/rates and production use remain subject to accountant/legal review; no compliance claim is made. Use the defaults above only for reversible implementation; flag changes before customer commitments or changes to the security boundary.

## SALES-004 owner approval (2026-11-24; DEC-010)

The owner explicitly approved the following provisional MVP policies in the SALES-004 execution brief. They authorize implementation; they are not validated statutory/customer requirements:

1. Generate invoices manually from confirmed sales orders; organization-specific sequential `INV-000001` numbering; no automatic annual reset.
2. One currency per invoice, inherited from its sales order.
3. Configurable organization tax rates; tax-exclusive pricing; no hardcoded statutory rate.
4. Line-level discounts using exact decimal calculations.
5. Manual payment methods: cash, bank transfer, POS, card, cheque, and other; allow multiple partial payments and reject overpayment.
6. Only unpaid issued invoices may be voided; paid corrections require the future credit workflow. Payment corrections use audited reversal entries rather than editing/deleting.
7. Operational financial records only, not a general accounting system. Accountant/legal review is required before statutory production use.

Reversible implementation defaults from the same approved brief: one active invoice per sales order; draft invoice amounts derive from ordered quantities and snapshotted order-line prices; tax rates are exact decimal percentages and tax is rounded half-up per line to the currency minor unit, falling back to two decimal places where no currency precision metadata exists; payment requests explicitly allocate the full payment to one invoice; only full payment reversals are supported; no unallocated customer-credit balance, gateway, currency conversion, or annual sequence reset. These details are engineering assumptions rather than owner-validated business/accounting requirements. Statutory fields, rates, rounding suitability and production compliance remain release-review items.
