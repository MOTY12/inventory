import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHmac } from "node:crypto";
import type {
  AuthRateLimitPolicy,
  RateLimitConfig,
} from "../common/rate-limiting/rate-limit-config";
import {
  RATE_LIMIT_CONFIG,
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from "../common/rate-limiting/rate-limit-store";
import {
  RateLimitExceededException,
  rateLimitUnavailableException,
} from "../common/rate-limiting/rate-limit.errors";

@Injectable()
export class AuthRateLimiter {
  private readonly logger = new Logger(AuthRateLimiter.name);

  constructor(
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(RATE_LIMIT_CONFIG) private readonly config: RateLimitConfig,
  ) {}

  async consume(input: {
    policy: AuthRateLimitPolicy;
    ip: string;
    account?: string;
  }): Promise<void> {
    const policy = this.config.policies[input.policy];
    const dimensions = [
      { name: "ip", value: input.ip, max: policy.max },
      ...(input.account && policy.accountMax
        ? [
            {
              name: "account",
              value: input.account.trim().toLowerCase(),
              max: policy.accountMax,
            },
          ]
        : []),
    ];

    for (const dimension of dimensions) {
      const digest = createHmac("sha256", this.config.hashSecret)
        .update(dimension.value)
        .digest("hex");
      const key = `stockroom:${this.config.namespace}:ratelimit:${input.policy}:${dimension.name}:${digest}`;
      let decision;
      try {
        decision = await this.store.consume(
          key,
          dimension.max,
          policy.windowMs,
        );
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: "rate_limit_store_unavailable",
            policy: input.policy,
            error_name: error instanceof Error ? error.name : "unknown",
          }),
        );
        throw rateLimitUnavailableException();
      }
      if (!decision.allowed) {
        const retryAfterSeconds = Math.max(1, decision.retryAfterSeconds);
        this.logger.warn(
          JSON.stringify({
            event: "rate_limit_rejected",
            policy: input.policy,
            dimension: dimension.name,
          }),
        );
        throw new RateLimitExceededException(retryAfterSeconds);
      }
    }
  }
}
