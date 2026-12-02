# Backup orchestration architecture

**Status:** Implemented as manually invoked tooling; production deployment and recovery acceptance remain open.

## Workflow

`npm run backup:create` acquires a PostgreSQL advisory lock derived from the database identity, exports a repeatable-read snapshot, and uses the same snapshot for `pg_dump` and selected reconciliation aggregates. It validates the custom archive, calculates a plaintext checksum, encrypts the archive with a unique AES-256-GCM data-encryption key, then stores the encrypted object. Local development uses a 32-byte secret key; AWS KMS mode obtains and wraps a per-backup key. A versioned header is authenticated as AES-GCM additional data. The manifest is separately authenticated with an HKDF-derived HMAC key. Neither plaintext keys nor customer records appear in the manifest.

After upload, the runner reads the object back and checks size and SHA-256 before writing and verifying the manifest. Status is `VERIFIED` only after those stages succeed. A signed local recovery candidate permits `backup:recover -- <backup-id>` to finish the same operation when upload succeeded but manifest persistence did not. It does not overwrite or mint a replacement artifact.

`backup:verify` validates manifest authentication, encrypted and decrypted checksums, GCM authentication, and PostgreSQL archive readability. `backup:restore` decrypts to a private temporary directory, calls the existing guardrail restore script for a separate empty database, checks Prisma migration state, and compares selected exact aggregate checksums. It never cuts over traffic. Temporary files created by the command are removed, but ordinary file removal does not promise secure physical erasure.

## Storage and operations

Local storage is for development only. Production configuration requires private S3 with public access blocks, versioning, bucket-owner-enforced ownership, expected bucket account, explicit AWS region, and AWS KMS. The S3 adapter uses unique keys, conditional upload behavior, bounded retries, multipart support and verification downloads. Deployment IAM, KMS permissions, real bucket policy, lifecycle cleanup and AWS CLI behavior still require a production-like validation.

Only one backup command may run at a time per database because the lock is held across the snapshot and archive operation. A dedicated one-shot backup worker invoked by an approved scheduler (for example, EventBridge Scheduler launching an ECS task) is the preferred deployment shape. No scheduler, cloud resource, frequency, region, account, retention period, RPO or RTO is selected or activated by this implementation. Runtime status is local JSON; centralized metrics, alert delivery and missed-backup alarms are not implemented.

Retention tooling is explicitly dry-run only. It lists candidate objects and protects invalid, incomplete and legal-hold identifiers; it does not delete objects or versions. Review incomplete multipart lifecycle behavior and backup version expiry with the owner before enabling any deletion policy.

The reconciliation snapshot covers selected table counts, exact inventory totals, movement totals, and invoice/payment totals by currency/status. It is not a full row-by-row ledger audit. Current API object storage contains generated report exports, which are reproducible from the database; source-file upload recovery was not found in the scanned API object-storage modules and must be added if such uploads are introduced.

Point-in-time recovery is not implemented. It requires PostgreSQL base backups/WAL archiving with tested retention and recovery tooling, or an explicitly selected managed PostgreSQL backup capability. Queue recovery remains based on durable PostgreSQL job state and BullMQ's existing pending/stalled-job recovery; it is not a Redis data backup.
