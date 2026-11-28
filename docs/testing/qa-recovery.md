# QA run recovery

QA fixtures and outcomes live under the ignored `.qa-runs/` directory. Keep the run ID, `scenarioName`, organization ID, resources and operation stage together. Manifests are written atomically under a per-run lock and reject secret-like fields.

Before resuming any run, confirm the organization, database identity, OWNER membership and local target with `npm run qa:preflight`. A failed preflight must not be bypassed. Use the scenario-specific `npm run qa:resume` only for a seed operation that is designed to recover exact existing records. Browser mutation retries need authoritative inspection first; never replay an ambiguous receipt, dispatch, fulfillment or payment. Preserve failed manifests and inspect their exact document IDs, idempotency keys and persisted ledger rows.

The operational browser suite currently records document IDs and completed stages but fails closed when a run already contains browser mutations. Its per-operation automatic browser recovery is a known gap. Use a fresh approved operational run only after investigating an incomplete run and establishing that new run-scoped records are safe. Do not delete records or reset a database to recover.
