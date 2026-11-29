import assert from "node:assert/strict";
import test from "node:test";
import { Reflector } from "@nestjs/core";
import {
  BusinessRateLimitGuard,
  BusinessRateLimit,
} from "../dist/common/rate-limiting/business-rate-limit.guard.js";
import { loadRateLimitConfig } from "../dist/common/rate-limiting/rate-limit-config.js";
import { OrganizationController } from "../dist/organizations/organization.controller.js";
import { ImportsController } from "../dist/imports/imports.controller.js";
import { ReportingController } from "../dist/reporting/reporting.controller.js";

function setup(overrides = {}, storeOverrides = {}) {
  const counts = new Map();
  const keys = [];
  const store = {
    async consume(key, max) {
      keys.push(key);
      const count = counts.get(key) ?? 0;
      counts.set(key, count + 1);
      return {
        allowed: count < max,
        retryAfterSeconds: count < max ? 0 : 9,
      };
    },
    async close() {},
    ...storeOverrides,
  };
  const config = loadRateLimitConfig({
    NODE_ENV: "test",
    JWT_ACCESS_SECRET: "unit-test-signing-secret-at-least-32-characters",
    RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_USER_MAX: "10",
    RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_ORGANIZATION_MAX: "1",
    ...overrides,
  });
  const guard = new BusinessRateLimitGuard(new Reflector(), store, config);
  class Handler {}
  Handler.prototype.run = function run() {};
  BusinessRateLimit("reportExportCreate")(
    Handler.prototype,
    "run",
    Object.getOwnPropertyDescriptor(Handler.prototype, "run"),
  );
  const handler = Handler.prototype.run;
  const activate = (userId, organizationId) =>
    guard.canActivate({
      getHandler: () => handler,
      getClass: () => Handler,
      switchToHttp: () => ({
        getRequest: () => ({
          auth: userId ? { sub: userId } : undefined,
          organization: organizationId ? { organizationId } : undefined,
        }),
      }),
    });
  return { activate, keys };
}

test("business rate limiter derives and isolates hashed user and organization dimensions", async () => {
  const { activate, keys } = setup();
  await activate("user-a", "org-a");
  await assert.rejects(activate("user-b", "org-a"), (error) => {
    assert.equal(error.getStatus(), 429);
    assert.equal(error.retryAfterSeconds, 9);
    return true;
  });
  await activate("user-b", "org-b");
  assert.equal(keys.length, 6);
  assert.ok(keys.every((key) => key.includes(":business:reportExportCreate:")));
  assert.ok(
    keys.every((key) => !key.includes("user-a") && !key.includes("org-a")),
  );
  assert.notEqual(keys[0], keys[2]);
  assert.equal(keys[1], keys[3]);
  assert.notEqual(keys[1], keys[5]);
});

test("business rate limiting fails closed without authenticated tenant context", async () => {
  const { activate } = setup();
  await assert.rejects(
    activate(undefined, "org-a"),
    (error) => error.getStatus() === 403,
  );
  await assert.rejects(
    activate("user-a", undefined),
    (error) => error.getStatus() === 403,
  );
});

test("business user allowance follows the verified user across organizations", async () => {
  const { activate } = setup({
    RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_USER_MAX: "1",
    RATE_LIMIT_BUSINESS_REPORT_EXPORT_CREATE_ORGANIZATION_MAX: "10",
  });
  await activate("user-a", "org-a");
  await assert.rejects(
    activate("user-a", "org-b"),
    (error) => error.getStatus() === 429,
  );
});

test("business rate limiting fails closed with the shared Redis outage response", async () => {
  const { activate } = setup(
    {},
    {
      async consume() {
        throw new Error("redis endpoint secret");
      },
    },
  );
  await assert.rejects(activate("user-a", "org-a"), (error) => {
    assert.equal(error.getStatus(), 503);
    assert.equal(error.getResponse().code, "RATE_LIMIT_UNAVAILABLE");
    assert.ok(!JSON.stringify(error.getResponse()).includes("redis endpoint"));
    return true;
  });
});

test("only expensive invitation, upload-preview, and export mutations carry policies", () => {
  const policyOf = (controller, method) =>
    Reflect.getMetadata(
      "inventory.business-rate-limit-policy",
      controller.prototype[method],
    );
  assert.equal(policyOf(OrganizationController, "invite"), "invitationCreate");
  assert.equal(
    policyOf(ImportsController, "previewProducts"),
    "productImportPreview",
  );
  assert.equal(
    policyOf(ImportsController, "previewOpeningBalances"),
    "openingBalanceImportPreview",
  );
  assert.equal(
    policyOf(ReportingController, "createExport"),
    "reportExportCreate",
  );
  assert.equal(
    policyOf(ReportingController, "retryExport"),
    "reportExportRetry",
  );
  assert.equal(policyOf(ReportingController, "listExports"), undefined);
  for (const [controller, method] of [
    [OrganizationController, "invite"],
    [ImportsController, "previewProducts"],
    [ImportsController, "previewOpeningBalances"],
    [ReportingController, "createExport"],
    [ReportingController, "retryExport"],
  ]) {
    assert.ok(
      Reflect.getMetadata("__guards__", controller.prototype[method])?.includes(
        BusinessRateLimitGuard,
      ),
      `${method} must enforce the business limiter`,
    );
  }
  assert.equal(
    Reflect.getMetadata(
      "__guards__",
      OrganizationController.prototype.invite,
    ).at(-1),
    BusinessRateLimitGuard,
    "invitation limiting runs after the organization and role guards",
  );
});
