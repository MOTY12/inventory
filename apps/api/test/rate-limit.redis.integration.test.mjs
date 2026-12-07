import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadRateLimitConfig } from "../dist/common/rate-limiting/rate-limit-config.js";
import { RedisRateLimitStore } from "../dist/common/rate-limiting/redis-rate-limit.store.js";

test(
  "Redis sliding-window limiter is atomic, expires automatically, and shares state across store instances",
  { skip: process.env.RUN_REDIS_INTEGRATION !== "1" },
  async () => {
    const prefix = `test_${randomUUID().replaceAll("-", "").slice(0, 24)}`;
    const config = loadRateLimitConfig({
      ...process.env,
      NODE_ENV: "test",
      RATE_LIMIT_NAMESPACE: prefix,
      RATE_LIMIT_HASH_SECRET:
        process.env.RATE_LIMIT_HASH_SECRET ??
        "redis-integration-secret-at-least-32-characters",
    });
    const first = new RedisRateLimitStore(config);
    const second = new RedisRateLimitStore(config);
    let unavailable;
    try {
      await Promise.all([first.waitUntilReady(), second.waitUntilReady()]);

      const key = `stockroom:${prefix}:ratelimit:integration:ip:${randomUUID()}`;
      const outcomes = await Promise.all(
        Array.from({ length: 40 }, (_, index) =>
          (index % 2 ? first : second).consume(key, 7, 1000),
        ),
      );
      assert.equal(outcomes.filter((outcome) => outcome.allowed).length, 7);
      const rejected = outcomes.find((outcome) => !outcome.allowed);
      assert.ok(rejected.retryAfterSeconds >= 1);
      assert.ok(rejected.retryAfterSeconds <= 1);

      await new Promise((resolve) => setTimeout(resolve, 1100));
      assert.equal((await second.consume(key, 7, 1000)).allowed, true);

      const uniqueMembersKey = `${key}:unique`;
      const collision = await Promise.all(
        Array.from({ length: 15 }, () =>
          first.consume(uniqueMembersKey, 5, 1000),
        ),
      );
      assert.equal(collision.filter((outcome) => outcome.allowed).length, 5);

      unavailable = new RedisRateLimitStore({
        ...config,
        commandTimeoutMs: 200,
        redis: { ...config.redis, port: 1 },
      });
      const startedAt = Date.now();
      await assert.rejects(unavailable.consume(`${key}:outage`, 1, 1000));
      assert.ok(
        Date.now() - startedAt < 1000,
        "unavailable Redis must fail within a bounded interval",
      );
    } finally {
      await Promise.all([first.close(), second.close(), unavailable?.close()]);
    }
  },
);
