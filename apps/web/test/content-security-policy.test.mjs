import assert from "node:assert/strict";
import test from "node:test";
import {
  contentSecurityPolicy,
  resolveCspMode,
} from "../src/content-security-policy.ts";

test("production CSP defaults to report-only and cannot be silently turned off", () => {
  assert.equal(resolveCspMode(undefined, "production"), "report-only");
  assert.equal(resolveCspMode("enforce", "production"), "enforce");
  assert.throws(() => resolveCspMode("off", "production"), /not permitted/);
  assert.equal(resolveCspMode(undefined, "development"), "off");
  assert.throws(() => resolveCspMode("disabled", "development"), /CSP_MODE/);
});

test("CSP requires a well-formed nonce and restricts script/object/frame sources", () => {
  const policy = contentSecurityPolicy("abC1234567890-_xyz+/==");
  assert.match(
    policy,
    /script-src 'self' 'nonce-abC1234567890-_xyz\+\/==' 'strict-dynamic'/,
  );
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.match(policy, /connect-src 'self'/);
  assert.doesNotMatch(policy, /data:|blob:/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  assert.throws(
    () => contentSecurityPolicy("client supplied nonce"),
    /malformed/,
  );
  assert.match(
    contentSecurityPolicy(
      "abC1234567890-_xyz+/==",
      "https://api.example.test/api/v1",
    ).match(/connect-src ([^;]+)/)?.[1] ?? "",
    /^'self' https:\/\/api\.example\.test$/,
  );
});
