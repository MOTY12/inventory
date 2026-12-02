# Recovery test results

## 2026-11-30 — encrypted backup implementation

- `npm run backup:test`: **8 passed, 0 failed** (synthetic/unit coverage).
- `npm run qa:test`: **33 passed, 0 failed**.
- Default `npm test`: API/shared **70 passed, 0 failed, 7 skipped**; web **8/8 passed**.
- `RUN_POSTGRES_INTEGRATION=1 npm test`: API/shared **70 passed, 3 failed, 4 skipped**. All three failures occurred before assertions because PostgreSQL was unavailable/connection attempts were blocked or refused; the web suite did not run in this invocation.
- `npm run qa:preflight`: failed because local API/web were not reachable, PostgreSQL/Redis/S3 could not be reached, migrations and QA identity could not be checked. No seed or business-data mutation was attempted.
- `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run build`, `npm run validate:env`, and Prisma validation: passed. See the session checkpoint for exact environment details.
- **Not run:** a real encrypted PostgreSQL backup, S3/S3Mock artifact upload/readback, KMS operation, manifest crash recovery, encrypted restore, target migration/reconciliation, bucket-policy validation or scheduled invocation. No recovery duration was measured in this run.

## Historical local drill

Earlier PostgreSQL 18 scratch-db and PostgreSQL/Redis/S3Mock recovery results remain documented in `backup-restore.md` and `docs/implementation/task-breakdown.md`. They predate this orchestration code and do not validate the new encryption, manifest, storage, or restore path. Keep those historical measurements separate from the current implementation evidence.
