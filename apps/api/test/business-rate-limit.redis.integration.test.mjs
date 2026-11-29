import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Reflector } from "@nestjs/core";
import test from "node:test";
import {
  BusinessRateLimit,
  BusinessRateLimitGuard,
} from "../dist/common/rate-limiting/business-rate-limit.guard.js";
import { loadRateLimitConfig } from "../dist/common/rate-limiting/rate-limit-config.js";
import { RedisRateLimitStore } from "../dist/common/rate-limiting/redis-rate-limit.store.js";

test(
  "business organization limits are atomic and shared by independent Redis clients",
  { skip: process.env.RUN_REDIS_INTEGRATION !== "1" },
  async () => {
    const namespace = `biz_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const env = {
      ...process.env,
      NODE_ENV: "test",
      RATE_LIMIT_NAMESPACE: namespace,
      RATE_LIMIT_HASH_SECRET:
        process.env.RATE_LIMIT_HASH_SECRET ??
        "business-redis-secret-at-least-32-characters",
      RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_USER_MAX: "100",
      RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_ORGANIZATION_MAX: "6",
      RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_WINDOW_MS: "10000",
    };
    const config = loadRateLimitConfig(env);
    const firstStore = new RedisRateLimitStore(config);
    const secondStore = new RedisRateLimitStore(config);
    class Route {}
    Route.prototype.run = function run() {};
    BusinessRateLimit("reportExportCreate")(
      Route.prototype,
      "run",
      Object.getOwnPropertyDescriptor(Route.prototype, "run"),
    );
    const handler = Route.prototype.run;
    const makeGuard = (store) =>
      new BusinessRateLimitGuard(new Reflector(), store, config);
    const guards = [makeGuard(firstStore), makeGuard(secondStore)];
    const attempt = (index) =>
      guards[index % 2].canActivate({
        getHandler: () => handler,
        getClass: () => Route,
        switchToHttp: () => ({
          getRequest: () => ({
            auth: { sub: `integration-user-${index}` },
            organization: { organizationId: "integration-shared-organization" },
          }),
        }),
      });

    try {
      await Promise.all([firstStore.waitUntilReady(), secondStore.waitUntilReady()]);
      const results = await Promise.allSettled(
        Array.from({ length: 30 }, (_, index) => attempt(index)),
      );
      assert.equal(results.filter((result) => result.status === "fulfilled").length, 6);
      const rejected = results.filter((result) => result.status === "rejected");
      assert.equal(rejected.length, 24);
      assert.ok(
        rejected.every((result) => result.reason.getStatus() === 429),
      );
      assert.ok(
        rejected.every((result) => result.reason.retryAfterSeconds >= 1),
      );
    } finally {
      await Promise.all([firstStore.close(), secondStore.close()]);
    }
  },
);
