import { test, expect } from "@playwright/test";

test.skip(
  !process.env.CSP_MODE || process.env.CSP_MODE === "off",
  "Set CSP_MODE=report-only or enforce on the web server for CSP browser acceptance",
);

test("public auth pages render and hydrate under a nonce CSP", async ({
  page,
}) => {
  const pageErrors = [];
  await page.addInitScript(() => {
    window.__stockroomCspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__stockroomCspViolations.push(event.violatedDirective);
    });
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const response = await page.goto("/login");
  expect(response?.status()).toBe(200);
  const headers = response.headers();
  const policy =
    headers["content-security-policy"] ??
    headers["content-security-policy-report-only"];
  expect(policy).toBeTruthy();
  const nonce = policy.match(/'nonce-([^']+)'/)?.[1];
  expect(nonce).toBeTruthy();
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).toContain("frame-ancestors 'none'");
  expect(
    await page.evaluate(
      (expected) =>
        Array.from(document.scripts).some(
          (script) => script.nonce === expected,
        ),
      nonce,
    ),
  ).toBe(true);
  await expect(page.getByRole("textbox", { name: /email/i })).toBeVisible();

  await page.setExtraHTTPHeaders({
    "x-nonce": "client-controlled-nonce-value",
    "content-security-policy": "script-src 'unsafe-inline'",
  });
  const repeat = await page.goto("/login");
  expect(repeat?.status()).toBe(200);
  const repeatedHeaders = repeat.headers();
  expect(repeatedHeaders["cache-control"]).toContain("no-store");
  const repeatPolicy =
    repeatedHeaders["content-security-policy"] ??
    repeatedHeaders["content-security-policy-report-only"];
  expect(repeatPolicy).toBeTruthy();
  expect(repeatPolicy.match(/'nonce-([^']+)'/)?.[1]).not.toEqual(nonce);
  expect(repeatPolicy).not.toContain("unsafe-inline");
  await page.setExtraHTTPHeaders({});

  await page.getByRole("link", { name: /create an account/i }).click();
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.locator("form")).toBeVisible();
  await page.goto("/forgot-password");
  await expect(page.locator("form")).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => window.__stockroomCspViolations)).toEqual(
    [],
  );
});

test("enforced CSP blocks an injected inline script while report-only mode reports without blocking", async ({
  page,
}) => {
  const response = await page.goto("/login");
  expect(response?.status()).toBe(200);
  const headers = response.headers();
  const enforced = Boolean(headers["content-security-policy"]);
  const policy =
    headers["content-security-policy"] ??
    headers["content-security-policy-report-only"];
  expect(policy).toBeTruthy();

  await page.addInitScript(() => {
    window.__stockroomCspProbeViolation = false;
    document.addEventListener(
      "securitypolicyviolation",
      () => (window.__stockroomCspProbeViolation = true),
      { once: true },
    );
  });
  await page.route("**/__stockroom_csp_probe", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      headers: {
        [enforced
          ? "Content-Security-Policy"
          : "Content-Security-Policy-Report-Only"]: policy,
      },
      body: "<!doctype html><html><head></head><body><script>window.__stockroomInjected = true</script></body></html>",
    }),
  );
  await page.goto("/__stockroom_csp_probe");
  await page.waitForTimeout(100);
  const result = await page.evaluate(() => ({
    executed: Boolean(window.__stockroomInjected),
    violation: window.__stockroomCspProbeViolation,
  }));

  if (enforced) {
    expect(result.executed).toBe(false);
    expect(result.violation).toBe(true);
  } else {
    expect(result.executed).toBe(true);
    expect(result.violation).toBe(true);
  }
});
