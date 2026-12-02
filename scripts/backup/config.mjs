import { resolve } from "node:path";

const numeric = (
  env,
  name,
  fallback,
  { min = 1, max = Number.MAX_SAFE_INTEGER } = {},
) => {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`Invalid ${name}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
};

const required = (env, name) => {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

export function loadBackupConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const environmentId = required(env, "BACKUP_ENVIRONMENT_ID");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/.test(environmentId)) {
    throw new Error("Invalid BACKUP_ENVIRONMENT_ID");
  }

  const storageProvider = required(env, "BACKUP_STORAGE_PROVIDER");
  if (!new Set(["local", "s3"]).has(storageProvider)) {
    throw new Error("BACKUP_STORAGE_PROVIDER must be local or s3");
  }

  const encryptionProvider = required(env, "BACKUP_ENCRYPTION_PROVIDER");
  if (!new Set(["local-key", "aws-kms"]).has(encryptionProvider)) {
    throw new Error("BACKUP_ENCRYPTION_PROVIDER must be local-key or aws-kms");
  }
  if (
    production &&
    (storageProvider !== "s3" || encryptionProvider !== "aws-kms")
  ) {
    throw new Error(
      "Production backups require S3 storage and AWS KMS encryption",
    );
  }

  const config = {
    production,
    environmentId,
    workDir: resolve(required(env, "BACKUP_WORK_DIR")),
    storageProvider,
    encryptionProvider,
    localKeyBase64: env.BACKUP_ENCRYPTION_KEY_BASE64,
    kmsKeyId: env.BACKUP_KMS_KEY_ID?.trim() || undefined,
    awsRegion:
      env.BACKUP_AWS_REGION?.trim() ||
      (!production ? env.S3_REGION?.trim() : undefined),
    bucket:
      env.BACKUP_S3_BUCKET?.trim() ||
      (!production ? env.S3_BUCKET?.trim() : undefined),
    expectedBucketOwner:
      env.BACKUP_S3_EXPECTED_BUCKET_OWNER?.trim() || undefined,
    prefix: (env.BACKUP_S3_PREFIX || "stockroom").replace(/^\/+|\/+$/g, ""),
    endpoint:
      env.BACKUP_S3_ENDPOINT?.trim() ||
      (!production ? env.S3_ENDPOINT?.trim() : undefined),
    accessKeyId: !production ? env.S3_ACCESS_KEY_ID : undefined,
    secretAccessKey: !production ? env.S3_SECRET_ACCESS_KEY : undefined,
    localDir: env.BACKUP_LOCAL_DIR ? resolve(env.BACKUP_LOCAL_DIR) : undefined,
    uploadTimeoutMs: numeric(env, "BACKUP_UPLOAD_TIMEOUT_MS", 600_000, {
      min: 1_000,
      max: 7_200_000,
    }),
    retries: numeric(env, "BACKUP_UPLOAD_RETRIES", 3, { min: 0, max: 10 }),
    maxConcurrent: numeric(env, "BACKUP_MAX_CONCURRENT", 1, { min: 1, max: 1 }),
    partSizeBytes: numeric(env, "BACKUP_S3_PART_SIZE_BYTES", 16 * 1024 * 1024, {
      min: 5 * 1024 * 1024,
      max: 128 * 1024 * 1024,
    }),
    retentionDays: env.BACKUP_RETENTION_DAYS
      ? numeric(env, "BACKUP_RETENTION_DAYS", undefined, { min: 1, max: 3650 })
      : undefined,
    rpoHours: env.BACKUP_RPO_HOURS
      ? numeric(env, "BACKUP_RPO_HOURS", undefined, { min: 1, max: 8760 })
      : undefined,
    rtoMinutes: env.BACKUP_RTO_MINUTES
      ? numeric(env, "BACKUP_RTO_MINUTES", undefined, { min: 1, max: 525_600 })
      : undefined,
  };

  if (storageProvider === "local") {
    if (!config.localDir)
      throw new Error("Missing BACKUP_LOCAL_DIR for local backup storage");
    if (production)
      throw new Error("Local backup storage is not permitted in production");
  } else {
    config.bucket = production
      ? required(env, "BACKUP_S3_BUCKET")
      : config.bucket || required(env, "BACKUP_S3_BUCKET");
    if (!/^[a-zA-Z0-9._-]+$/.test(config.bucket))
      throw new Error("Invalid BACKUP_S3_BUCKET");
    config.awsRegion = production
      ? required(env, "BACKUP_AWS_REGION")
      : config.awsRegion || required(env, "BACKUP_AWS_REGION");
    if (!/^[a-z0-9-]+$/.test(config.awsRegion))
      throw new Error("Invalid BACKUP_AWS_REGION");
    if (config.endpoint && production) {
      throw new Error(
        "Custom S3 endpoints are not permitted for production backups",
      );
    }
  }

  if (encryptionProvider === "local-key") {
    if (production)
      throw new Error("Local key encryption is not permitted in production");
    if (!/^[A-Za-z0-9+/]{43}=$/.test(config.localKeyBase64 || "")) {
      throw new Error(
        "BACKUP_ENCRYPTION_KEY_BASE64 must be a 32-byte base64 key",
      );
    }
    if (Buffer.from(config.localKeyBase64, "base64").length !== 32) {
      throw new Error("BACKUP_ENCRYPTION_KEY_BASE64 must decode to 32 bytes");
    }
  } else {
    config.kmsKeyId = required(env, "BACKUP_KMS_KEY_ID");
    if (
      !config.kmsKeyId.startsWith("arn:") &&
      !config.kmsKeyId.startsWith("alias/")
    ) {
      throw new Error("BACKUP_KMS_KEY_ID must be an ARN or alias");
    }
  }

  if (
    production &&
    (!config.retentionDays || !config.rpoHours || !config.rtoMinutes)
  ) {
    throw new Error(
      "Production backup execution requires owner-approved BACKUP_RETENTION_DAYS, BACKUP_RPO_HOURS and BACKUP_RTO_MINUTES",
    );
  }
  if (production && !/^\d{12}$/.test(config.expectedBucketOwner || "")) {
    throw new Error(
      "Production S3 backups require BACKUP_S3_EXPECTED_BUCKET_OWNER",
    );
  }
  if (
    !/^[a-zA-Z0-9._/-]+$/.test(config.prefix) ||
    config.prefix.includes("..")
  ) {
    throw new Error("Invalid BACKUP_S3_PREFIX");
  }

  return config;
}
