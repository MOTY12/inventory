import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadRateLimitConfig } from "../dist/common/rate-limiting/rate-limit-config.js";
import { RedisRateLimitStore } from "../dist/common/rate-limiting/redis-rate-limit.store.js";

async function unusedLoopbackPort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No TCP port allocated");
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

function startRedis(port, directory) {
  const child = spawn(
    process.env.REDIS_SERVER_BIN || "redis-server",
    [
      "--bind",
      "127.0.0.1",
      "--port",
      String(port),
      "--save",
      "",
      "--appendonly",
      "no",
      "--dir",
      directory,
      "--daemonize",
      "no",
      "--loglevel",
      "warning",
    ],
    { stdio: "ignore" },
  );
  return child;
}

async function stopRedis(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  let timer;
  try {
    await Promise.race([
      exited,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Disposable Redis did not stop")),
          3000,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test(
  "the same Redis limiter client recovers and remains atomic after an isolated server restart",
  { skip: process.env.RUN_REDIS_RECOVERY !== "1", timeout: 30_000 },
  async () => {
    const port = await unusedLoopbackPort();
    const directory = await mkdtemp(
      path.join(os.tmpdir(), "stockroom-redis-recovery-"),
    );
    const namespace = `recover_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const config = loadRateLimitConfig({
      ...process.env,
      NODE_ENV: "test",
      REDIS_HOST: "127.0.0.1",
      REDIS_PORT: String(port),
      RATE_LIMIT_NAMESPACE: namespace,
      RATE_LIMIT_HASH_SECRET:
        process.env.RATE_LIMIT_HASH_SECRET ??
        "redis-recovery-secret-at-least-32-characters",
      RATE_LIMIT_REDIS_TIMEOUT_MS: "300",
    });
    const limiterClient = new RedisRateLimitStore(config);
    let redisProcess;
    try {
      redisProcess = startRedis(port, directory);
      await limiterClient.waitUntilReady(8000);
      const beforeKey = `stockroom:${namespace}:ratelimit:recovery:before`;
      assert.equal(
        (await limiterClient.consume(beforeKey, 2, 10_000)).allowed,
        true,
      );

      await stopRedis(redisProcess);
      await assert.rejects(limiterClient.consume(beforeKey, 2, 10_000));
      await pause(100);

      redisProcess = startRedis(port, directory);
      await limiterClient.waitUntilReady(10_000);
      // Persistence is disabled for this private server: no counter survival is claimed.
      assert.equal(
        (await limiterClient.consume(beforeKey, 2, 10_000)).allowed,
        true,
      );

      const atomicKey = `stockroom:${namespace}:ratelimit:recovery:concurrent`;
      const results = await Promise.all(
        Array.from({ length: 30 }, () =>
          limiterClient.consume(atomicKey, 3, 10_000),
        ),
      );
      assert.equal(results.filter((result) => result.allowed).length, 3);
      assert.equal(results.filter((result) => !result.allowed).length, 27);
    } finally {
      await limiterClient.close();
      if (redisProcess) await stopRedis(redisProcess);
      await rm(directory, { recursive: true, force: true });
    }
  },
);
