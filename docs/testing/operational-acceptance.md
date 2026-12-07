# Operational browser acceptance

The `operational-browser` QA scenario prepares run-scoped master data only: two branches, two warehouses, one each of unit, category, product, supplier and customer. It does not create purchase orders, transfers, sales orders, or opening stock. The seed and verifier use the exact QA OWNER and organization gates in the existing QA harness.

## Safe execution

1. Start the local stack without resetting volumes.
2. Confirm `.env` points at the intended local database and the pre-approved QA organization and OWNER login.
3. Run `npm run qa:preflight`; do not seed when it is not READY.
4. Create a run with `QA_SCENARIO=operational-browser npm run qa:seed` and retain the printed run ID.
5. Verify the run with `QA_SCENARIO=operational-browser QA_RUN_ID=<run-id> npm run qa:verify`.
6. Run `QA_SCENARIO=operational-browser QA_RUN_ID=<run-id> npm run qa:e2e:operations`.

The browser test uses the actual PO, transfer and sales order interfaces for 100 at ₦5,000, two partial receipts (60 and 40), a 30-unit transfer with receipts (10 and 20), and a 20-unit order fulfilled in two steps (8 and 12). Its final check reads only the fixture product's organization-scoped inventory balances and immutable stock movements from PostgreSQL. Finance and report acceptance remain separate suites (`qa:e2e:finance` and `qa:e2e:reports`) and their own approved manifests.

## Recovery and safety

The run manifest records the run-scoped resources, each created document ID and the last fully verified stage. A manifest that has begun browser mutations is deliberately rejected by a fresh full-lifecycle invocation: inspect its recorded IDs and database state before resuming; do not repeat an ambiguous mutation or erase the run. Each browser invocation needs a fresh, preflight-approved run until resumable per-operation recovery is added. Do not delete failed QA runs automatically.

The browser test is destructive only to its own QA data and adds records; it does not reset, truncate, or remove rows. Never point it at production or an existing business organization. Existing report/finance browser suites must be executed separately; discovery is not acceptance evidence.

## Current execution evidence

As of 2026-11-28, operational browser execution is **blocked**: local API readiness and database checks succeeded, but preflight rejected the configured account because it is not an active OWNER of the exact approved QA organization. No scenario was seeded and no business data was mutated. Browser workflow, real PostgreSQL reconciliation, invoice/payment integration and report integration remain unverified. See [next-session.md](../progress/next-session.md) for the current exact environment result.
