export const AUTH_RATE_LIMIT_POLICIES = [
  "registration",
  "login",
  "refresh",
  "emailVerification",
  "resendVerification",
  "passwordRecovery",
  "passwordReset",
] as const;

export type AuthRateLimitPolicy = (typeof AUTH_RATE_LIMIT_POLICIES)[number];

export const BUSINESS_RATE_LIMIT_POLICIES = [
  "invitationCreate",
  "productImportPreview",
  "openingBalanceImportPreview",
  "reportExportCreate",
  "reportExportRetry",
] as const;

export type BusinessRateLimitPolicy =
  (typeof BUSINESS_RATE_LIMIT_POLICIES)[number];

export interface RateLimitPolicyConfig {
  max: number;
  windowMs: number;
  accountMax?: number;
}

export interface BusinessRateLimitPolicyConfig {
  userMax: number;
  organizationMax: number;
  windowMs: number;
}

export interface RateLimitConfig {
  namespace: string;
  hashSecret: string;
  commandTimeoutMs: number;
  redis: {
    host: string;
    port: number;
    username?: string;
    password?: string;
    tls: boolean;
  };
  policies: Record<AuthRateLimitPolicy, RateLimitPolicyConfig>;
  businessPolicies: Record<
    BusinessRateLimitPolicy,
    BusinessRateLimitPolicyConfig
  >;
}

const defaults: Record<AuthRateLimitPolicy, RateLimitPolicyConfig> = {
  registration: { max: 10, windowMs: 60_000, accountMax: 10 },
  login: { max: 10, windowMs: 60_000, accountMax: 30 },
  refresh: { max: 10, windowMs: 60_000 },
  emailVerification: { max: 5, windowMs: 60_000 },
  resendVerification: { max: 10, windowMs: 60_000, accountMax: 30 },
  passwordRecovery: { max: 5, windowMs: 60_000, accountMax: 30 },
  passwordReset: { max: 5, windowMs: 60_000 },
};

const businessDefaults: Record<
  BusinessRateLimitPolicy,
  BusinessRateLimitPolicyConfig
> = {
  invitationCreate: { userMax: 10, organizationMax: 30, windowMs: 60_000 },
  productImportPreview: { userMax: 5, organizationMax: 10, windowMs: 60_000 },
  openingBalanceImportPreview: {
    userMax: 5,
    organizationMax: 10,
    windowMs: 60_000,
  },
  reportExportCreate: { userMax: 5, organizationMax: 15, windowMs: 60_000 },
  reportExportRetry: { userMax: 10, organizationMax: 30, windowMs: 60_000 },
};

function integer(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a positive integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be between ${min} and ${max}`);
  }
  return value;
}

export function loadRateLimitConfig(
  env: NodeJS.ProcessEnv = process.env,
): RateLimitConfig {
  const namespace = env.RATE_LIMIT_NAMESPACE ?? env.NODE_ENV ?? "development";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/.test(namespace)) {
    throw new Error("RATE_LIMIT_NAMESPACE must be 1-32 safe characters");
  }
  const hashSecret = env.RATE_LIMIT_HASH_SECRET ?? env.JWT_ACCESS_SECRET;
  if (!hashSecret || hashSecret.length < 32) {
    throw new Error(
      "RATE_LIMIT_HASH_SECRET must contain at least 32 characters",
    );
  }
  if (env.NODE_ENV === "production" && !env.RATE_LIMIT_HASH_SECRET) {
    throw new Error("RATE_LIMIT_HASH_SECRET must be configured in production");
  }
  if (
    env.REDIS_TLS !== undefined &&
    !["true", "false"].includes(env.REDIS_TLS)
  ) {
    throw new Error('REDIS_TLS must be "true" or "false"');
  }

  const policies = {} as Record<AuthRateLimitPolicy, RateLimitPolicyConfig>;
  for (const policy of AUTH_RATE_LIMIT_POLICIES) {
    const prefix = `RATE_LIMIT_${policy.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`;
    const base = defaults[policy];
    policies[policy] = {
      max: integer(env, `${prefix}_MAX`, base.max, 1, 10_000),
      windowMs: integer(
        env,
        `${prefix}_WINDOW_MS`,
        base.windowMs,
        1000,
        3_600_000,
      ),
      ...(base.accountMax === undefined
        ? {}
        : {
            accountMax: integer(
              env,
              `${prefix}_ACCOUNT_MAX`,
              base.accountMax,
              1,
              100_000,
            ),
          }),
    };
  }

  const businessPolicies = {} as Record<
    BusinessRateLimitPolicy,
    BusinessRateLimitPolicyConfig
  >;
  for (const policy of BUSINESS_RATE_LIMIT_POLICIES) {
    const prefix = `RATE_LIMIT_BUSINESS_${policy.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`;
    const base = businessDefaults[policy];
    businessPolicies[policy] = {
      userMax: integer(env, `${prefix}_USER_MAX`, base.userMax, 1, 10_000),
      organizationMax: integer(
        env,
        `${prefix}_ORGANIZATION_MAX`,
        base.organizationMax,
        1,
        100_000,
      ),
      windowMs: integer(
        env,
        `${prefix}_WINDOW_MS`,
        base.windowMs,
        1000,
        3_600_000,
      ),
    };
  }

  const port = integer(env, "REDIS_PORT", 6379, 1, 65535);
  const commandTimeoutMs = integer(
    env,
    "RATE_LIMIT_REDIS_TIMEOUT_MS",
    500,
    50,
    2000,
  );
  const host = env.REDIS_HOST?.trim() || "127.0.0.1";
  if (env.NODE_ENV === "production" && !env.REDIS_HOST?.trim()) {
    throw new Error("REDIS_HOST must be configured in production");
  }
  return {
    namespace,
    hashSecret,
    commandTimeoutMs,
    redis: {
      host,
      port,
      ...(env.REDIS_USERNAME ? { username: env.REDIS_USERNAME } : {}),
      ...(env.REDIS_PASSWORD ? { password: env.REDIS_PASSWORD } : {}),
      tls: env.REDIS_TLS === "true",
    },
    policies,
    businessPolicies,
  };
}
