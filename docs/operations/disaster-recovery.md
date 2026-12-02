# Disaster recovery strategy and open gates

This is an implementation description, not a customer recovery commitment. RPO, RTO, backup frequency, retention, hosting/data residency and recovery-region choices require explicit owner approval.

## Current recovery paths

- PostgreSQL: encrypted custom-format archive runner; isolated empty-target restore with source/target checks; Prisma migration check and selected aggregate reconciliation. Point-in-time recovery/WAL archiving is not implemented.
- Redis/BullMQ: PostgreSQL is durable job state. Existing startup dispatch and stalled-job recovery restore export work after Redis/worker interruption. Do not flush or manually rewrite queue state.
- Object storage: generated report exports can be regenerated from PostgreSQL records. Backup tool can place database archives in S3, but an independently administered production recovery destination is not configured or tested. No uploaded source files were found in the API object-storage services inspected.
- Application: restore and smoke checks do not authorize traffic cutover. Keep original services/data unchanged until a separately approved recovery/cutover plan is executed.

## Required before operational acceptance

1. Approve recovery targets, frequency, retention, data-residency and recovery-account ownership.
2. Configure a private versioned bucket and least-privilege backup/recovery roles with validated KMS permissions and independent recovery access.
3. Choose and provision a dedicated one-shot worker and scheduler; EventBridge Scheduler plus ECS is a candidate only, not a selected architecture.
4. Run a real encrypted backup, remote-object verification, interrupted-manifest recovery, and restore into a fresh isolated database with a matching PostgreSQL client.
5. Record actual backup/restore duration, archive/object sizes, migration state and reconciliation results; run tenant/warehouse authorization and service-readiness smoke checks against the restored environment.
6. Add centralized status/metrics and alerting for failures, stale verified backups and failed restores. The current status JSON is local and cannot alert operators.
7. Define and test WAL/PITR or managed database-native recovery if the approved RPO requires recovery points between full backups.

## Evidence boundary

Earlier local PostgreSQL/Redis/S3Mock recovery drills are recorded in `backup-restore.md` and the task ledger. In the 2026-11-30 implementation session, no live database or object-store backup/restore could be executed because Docker was not runnable and PostgreSQL/Redis/S3 connections were unavailable. Synthetic backup tests are not evidence of durability or measured RPO/RTO.
