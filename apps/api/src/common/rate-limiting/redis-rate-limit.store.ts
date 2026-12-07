import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import Redis from "ioredis";
import type { RateLimitConfig } from "./rate-limit-config";
import type { RateLimitDecision, RateLimitStore } from "./rate-limit-store";

const SLIDING_WINDOW_SCRIPT = `
local time = redis.call('TIME')
local now = (tonumber(time[1]) * 1000) + math.floor(tonumber(time[2]) / 1000)
local window = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local member = ARGV[3]
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
local count = redis.call('ZCARD', KEYS[1])
if count >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  local retry = math.max(1, math.ceil((tonumber(oldest[2]) + window - now) / 1000))
  return {0, retry}
end
redis.call('ZADD', KEYS[1], now, member)
redis.call('PEXPIRE', KEYS[1], window)
return {1, 0}
`;

@Injectable()
export class RedisRateLimitStore implements RateLimitStore, OnModuleDestroy {
  private readonly logger = new Logger(RedisRateLimitStore.name);
  private readonly redis: Redis;
  private observedConnectionError = false;

  constructor(config: RateLimitConfig) {
    this.redis = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      ...(config.redis.username ? { username: config.redis.username } : {}),
      ...(config.redis.password ? { password: config.redis.password } : {}),
      ...(config.redis.tls ? { tls: {} } : {}),
      lazyConnect: false,
      enableOfflineQueue: false,
      enableReadyCheck: true,
      connectTimeout: config.commandTimeoutMs,
      commandTimeout: config.commandTimeoutMs,
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => Math.min(attempt * 250, 5000),
    });
    this.redis.on("error", (error: Error) => {
      this.observedConnectionError = true;
      this.logger.warn(
        JSON.stringify({
          event: "rate_limit_redis_connection_error",
          error_name: error.name,
        }),
      );
    });
    this.redis.on("ready", () => {
      if (!this.observedConnectionError) return;
      this.observedConnectionError = false;
      this.logger.log(JSON.stringify({ event: "rate_limit_redis_recovered" }));
    });
  }

  async consume(
    key: string,
    max: number,
    windowMs: number,
  ): Promise<RateLimitDecision> {
    const result = (await this.redis.eval(
      SLIDING_WINDOW_SCRIPT,
      1,
      key,
      String(windowMs),
      String(max),
      `${Date.now()}:${randomUUID()}`,
    )) as [number, number];
    return {
      allowed: Number(result[0]) === 1,
      retryAfterSeconds: Math.max(0, Number(result[1])),
    };
  }

  async waitUntilReady(timeoutMs = 2000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.redis.status !== "ready" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (this.redis.status !== "ready") {
      throw new Error("Redis did not become ready before the test timeout");
    }
  }

  async close(): Promise<void> {
    if (this.redis.status === "end") return;
    try {
      if (this.redis.status === "ready") await this.redis.quit();
      else this.redis.disconnect();
    } catch {
      this.redis.disconnect();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
