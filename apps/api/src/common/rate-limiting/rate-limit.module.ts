import { Module } from "@nestjs/common";
import { RATE_LIMIT_CONFIG, RATE_LIMIT_STORE } from "./rate-limit-store";
import { loadRateLimitConfig } from "./rate-limit-config";
import { RedisRateLimitStore } from "./redis-rate-limit.store";
import { BusinessRateLimitGuard } from "./business-rate-limit.guard";

@Module({
  providers: [
    BusinessRateLimitGuard,
    {
      provide: RATE_LIMIT_CONFIG,
      useFactory: () => loadRateLimitConfig(),
    },
    {
      provide: RATE_LIMIT_STORE,
      useFactory: (config: ReturnType<typeof loadRateLimitConfig>) =>
        new RedisRateLimitStore(config),
      inject: [RATE_LIMIT_CONFIG],
    },
  ],
  exports: [RATE_LIMIT_CONFIG, RATE_LIMIT_STORE, BusinessRateLimitGuard],
})
export class RateLimitModule {}
