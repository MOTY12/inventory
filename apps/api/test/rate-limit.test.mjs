import assert from "node:assert/strict";
import test from "node:test";
import { AuthRateLimiter } from "../dist/identity/auth-rate-limiter.js";
import { loadRateLimitConfig } from "../dist/common/rate-limiting/rate-limit-config.js";

function config(overrides = {}) {
  return loadRateLimitConfig({
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: "test-secret-that-is-more-than-32-characters-long",
    REDIS_HOST: "127.0.0.1",
    ...overrides,
  });
}

test("rate-limit configuration preserves the documented auth policies and validates overrides", () => {
  const defaults = config();
  assert.deepEqual(defaults.policies.login, {
    max: 10,
    windowMs: 60_000,
    accountMax: 30,
  });
  assert.deepEqual(defaults.policies.passwordRecovery, {
    max: 5,
    windowMs: 60_000,
    accountMax: 30,
  });
  assert.deepEqual(defaults.businessPolicies.reportExportCreate, {
    userMax: 5,
    organizationMax: 15,
    windowMs: 60_000,
  });
  assert.equal(
    config({ RATE_LIMIT_BUSINESS_INVITATION_CREATE_ORGANIZATION_MAX: "42" })
      .businessPolicies.invitationCreate.organizationMax,
    42,
  );
  assert.equal(defaults.redis.host, "127.0.0.1");
  assert.equal(config({ RATE_LIMIT_LOGIN_MAX: "7" }).policies.login.max, 7);
  assert.throws(
    () => config({ RATE_LIMIT_LOGIN_MAX: "0" }),
    /between 1 and 10000/,
  );
  assert.throws(
    () => config({ RATE_LIMIT_NAMESPACE: "../unsafe" }),
    /safe characters/,
  );
  assert.throws(
    () => config({ NODE_ENV: "production", RATE_LIMIT_HASH_SECRET: undefined }),
    /must be configured in production/,
  );
  assert.throws(
    () =>
      config({
        NODE_ENV: "production",
        RATE_LIMIT_HASH_SECRET: "production-secret-that-is-more-than-32-chars",
        REDIS_HOST: "",
      }),
    /REDIS_HOST must be configured in production/,
  );
  assert.throws(() => config({ REDIS_TLS: "sometimes" }), /REDIS_TLS must be/);
});

test("auth limiter hashes account identifiers and returns a retry delay on exhaustion", async () => {
  const usedKeys = new Map();
  const store = {
    async consume(key, max) {
      const count = usedKeys.get(key) ?? 0;
      usedKeys.set(key, count + 1);
      return count < max
        ? { allowed: true, retryAfterSeconds: 0 }
        : { allowed: false, retryAfterSeconds: 12 };
    },
    async close() {},
  };
  const limiter = new AuthRateLimiter(store, config());
  await limiter.consume({
    policy: "login",
    ip: "127.0.0.1",
    account: "Person@Example.test",
  });
  const key = [...usedKeys.keys()].find((candidate) =>
    candidate.includes(":account:"),
  );
  assert.ok(key);
  assert.ok(!key.includes("Person") && !key.includes("Example"));
  await limiter.consume({
    policy: "login",
    ip: "198.51.100.10",
    account: "another@example.test",
  });
  const accountKeys = [...usedKeys.keys()].filter((candidate) =>
    candidate.includes(":account:"),
  );
  assert.equal(accountKeys.length, 2);
  assert.notEqual(accountKeys[0], accountKeys[1]);

  const cappedStore = {
    async consume() {
      return { allowed: false, retryAfterSeconds: 12 };
    },
  };
  await assert.rejects(
    new AuthRateLimiter(cappedStore, config()).consume({
      policy: "login",
      ip: "127.0.0.1",
    }),
    (error) =>
      error.getStatus() === 429 &&
      error.retryAfterSeconds === 12 &&
      error.getResponse().code === "RATE_LIMITED",
  );
});

test("auth limiter fails closed with a distinct 503 when Redis is unavailable", async () => {
  const limiter = new AuthRateLimiter(
    {
      consume: async () => {
        throw new Error("private connection details");
      },
    },
    config(),
  );
  await assert.rejects(
    limiter.consume({ policy: "login", ip: "127.0.0.1" }),
    (error) =>
      error.getStatus() === 503 &&
      error.getResponse().code === "RATE_LIMIT_UNAVAILABLE" &&
      !JSON.stringify(error.getResponse()).includes(
        "private connection details",
      ),
  );
});
