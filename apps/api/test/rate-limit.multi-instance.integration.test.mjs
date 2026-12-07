import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { randomUUID } from "node:crypto";

const enabled = process.env.RUN_REDIS_INTEGRATION === "1";

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No API test port allocated");
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

async function waitForApi(baseUrl, child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("API process exited before readiness");
    try {
      const response = await fetch(`${baseUrl}/api/v1/status`, {
        signal: AbortSignal.timeout(300),
      });
      if (response.status === 200) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`API instance did not become ready: ${child.testOutput ?? "no startup output"}`);
}

function startApi(port, namespace) {
  const child = spawn(process.execPath, ["dist/main.js"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env,
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: String(port),
      DATABASE_URL:
        "postgresql://inventory:test-only@127.0.0.1:1/not-used?connect_timeout=1",
      DATABASE_CONNECT_ON_STARTUP: "false",
      REPORT_EXPORT_WORKER_ENABLED: "false",
      JWT_ACCESS_SECRET: "test-access-secret-with-at-least-32-characters",
      RATE_LIMIT_HASH_SECRET: "test-rate-limit-hash-secret-with-32-chars",
      RATE_LIMIT_NAMESPACE: namespace,
      RATE_LIMIT_LOGIN_MAX: "10",
      RATE_LIMIT_LOGIN_ACCOUNT_MAX: "100",
      API_TRUSTED_PROXIES: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.testOutput = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding("utf8").on("data", (chunk) => {
      child.testOutput += chunk;
    });
  }
  return child;
}

test(
  "two independent API processes share the Redis limit and honor the trusted proxy chain",
  { skip: !enabled },
  async () => {
    const portA = await availablePort();
    let portB = await availablePort();
    while (portB === portA) portB = await availablePort();
    const namespace = `multi_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const apiA = startApi(portA, namespace);
    const apiB = startApi(portB, namespace);
    const baseA = `http://127.0.0.1:${portA}`;
    const baseB = `http://127.0.0.1:${portB}`;
    const forwarding = "203.0.113.7, 198.51.100.9";

    try {
      await Promise.all([waitForApi(baseA, apiA), waitForApi(baseB, apiB)]);
      for (let index = 0; index < 10; index += 1) {
        const response = await fetch(
          `${index % 2 ? baseB : baseA}/api/v1/auth/login`,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-forwarded-for": forwarding,
            },
            body: JSON.stringify({
              email: "rate-limit-test@example.test",
              password: "incorrect password for disposable test",
            }),
          },
        );
        assert.notEqual(
          response.status,
          429,
          `request ${index + 1} must be allowed by the limiter`,
        );
      }

      const limited = await fetch(`${baseB}/api/v1/auth/login`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "192.0.2.44, 198.51.100.9",
        },
        body: JSON.stringify({
          email: "another-test-account@example.test",
          password: "incorrect password for disposable test",
        }),
      });
      assert.equal(limited.status, 429);
      const retryAfter = Number(limited.headers.get("retry-after"));
      assert.ok(
        Number.isInteger(retryAfter) && retryAfter >= 1 && retryAfter <= 60,
      );
      const body = await limited.json();
      assert.equal(body.error.code, "RATE_LIMITED");
      assert.equal(body.error.message, "Too many requests");
      assert.match(body.error.request_id, /^[0-9a-f-]{36}$/);

      const concurrent = await Promise.all(
        Array.from({ length: 30 }, (_, index) =>
          fetch(`${index % 2 ? baseB : baseA}/api/v1/auth/login`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-forwarded-for": "198.51.100.77",
            },
            body: JSON.stringify({
              email: "concurrent-rate-limit@example.test",
              password: "incorrect password for disposable test",
            }),
          }),
        ),
      );
      assert.equal(
        concurrent.filter((response) => response.status !== 429).length,
        10,
      );
      assert.equal(
        concurrent.filter((response) => response.status === 429).length,
        20,
      );
    } finally {
      for (const child of [apiA, apiB]) {
        if (child.exitCode === null) child.kill("SIGTERM");
      }
      await Promise.all(
        [apiA, apiB].map((child) =>
          child.exitCode === null
            ? Promise.race([
                once(child, "exit"),
                new Promise((resolve) => setTimeout(resolve, 2000)),
              ])
            : Promise.resolve(),
        ),
      );
    }
  },
);
