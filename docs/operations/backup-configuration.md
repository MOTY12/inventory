# Backup configuration

See `.env.example` for variable names. Keep values in ignored `.env` for local work or the deployment secret manager; never put credentials or key material in Git, manifests, command-line arguments or logs.

## Local development

Set a non-production environment ID, private work directory, `BACKUP_STORAGE_PROVIDER=local`, `BACKUP_LOCAL_DIR`, and `BACKUP_ENCRYPTION_PROVIDER=local-key`. Generate a unique development key with `openssl rand -base64 32` and place it only in the local secret store as `BACKUP_ENCRYPTION_KEY_BASE64`. Keep archive work and local artifacts access-restricted. The repository sample leaves the key blank.

## Production gate

Production rejects local storage and local keys. It requires S3, AWS KMS, `BACKUP_S3_BUCKET`, `BACKUP_S3_PREFIX`, `BACKUP_AWS_REGION`, `BACKUP_S3_EXPECTED_BUCKET_OWNER`, `BACKUP_KMS_KEY_ID`, and owner-approved numeric values for `BACKUP_RETENTION_DAYS`, `BACKUP_RPO_HOURS`, and `BACKUP_RTO_MINUTES`. AWS credentials use the normal SDK/CLI role chain. The expected owner, region, retention, backup frequency and recovery account must come from deployment approval; this document does not choose them. `BACKUP_MAX_CONCURRENT` is fixed at 1 for now. Upload timeout, retry count and multipart part size have bounded configurable values.

No production configuration, AWS resource, scheduler, IAM role or encryption key was provisioned. No backup frequency, RPO/RTO, retention, residency, or recovery-region commitment is approved. Validate KMS/CLI interoperability, IAM least privilege, bucket policies, versioning, public access blocks, ownership enforcement, object lifecycle and restore access before production use.
