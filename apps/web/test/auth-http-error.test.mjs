import assert from "node:assert/strict";
import test from "node:test";
import { apiRequestErrorMessage } from "../src/features/auth/http-error.ts";

test("rate-limited authentication provides the server retry delay", () => {
  assert.equal(
    apiRequestErrorMessage(429, "17", "Too many authentication attempts"),
    "Too many attempts. Please try again in 17 seconds.",
  );
  assert.equal(
    apiRequestErrorMessage(429, "invalid"),
    "Too many attempts. Please try again shortly.",
  );
});

test("other API errors keep the server-provided safe message", () => {
  assert.equal(
    apiRequestErrorMessage(
      503,
      null,
      "Authentication is temporarily unavailable",
    ),
    "Authentication is temporarily unavailable",
  );
});
