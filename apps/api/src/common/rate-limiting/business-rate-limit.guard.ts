import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  SetMetadata,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { createHmac } from "node:crypto";
import type { OrganizationRequest } from "../../organizations/organization-context.guard";
import {
  type BusinessRateLimitPolicy,
  type RateLimitConfig,
} from "./rate-limit-config";
import {
  RATE_LIMIT_CONFIG,
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from "./rate-limit-store";
import {
  RateLimitExceededException,
  rateLimitUnavailableException,
} from "./rate-limit.errors";

const BUSINESS_RATE_LIMIT_POLICY = "inventory.business-rate-limit-policy";

export function BusinessRateLimit(policy: BusinessRateLimitPolicy) {
  return SetMetadata(BUSINESS_RATE_LIMIT_POLICY, policy);
}

@Injectable()
export class BusinessRateLimitGuard implements CanActivate {
  private readonly logger = new Logger(BusinessRateLimitGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(RATE_LIMIT_CONFIG) private readonly config: RateLimitConfig,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const policyName = this.reflector.getAllAndOverride<
      BusinessRateLimitPolicy | undefined
    >(BUSINESS_RATE_LIMIT_POLICY, [context.getHandler(), context.getClass()]);
    if (!policyName) return true;

    const request = context.switchToHttp().getRequest<OrganizationRequest>();
    const userId = request.auth?.sub;
    const organizationId = request.organization?.organizationId;
    // This guard is deliberately ordered after the access, membership, and
    // capability guards on every decorated route. Missing context fails closed.
    if (!userId || !organizationId) {
      throw new ForbiddenException(
        "Authenticated organization context required",
      );
    }

    const policy = this.config.businessPolicies[policyName];
    const dimensions = [
      { dimension: "user", value: userId, max: policy.userMax },
      {
        dimension: "organization",
        value: organizationId,
        max: policy.organizationMax,
      },
    ] as const;

    for (const item of dimensions) {
      const digest = createHmac("sha256", this.config.hashSecret)
        .update(item.value)
        .digest("hex");
      const key = `stockroom:${this.config.namespace}:ratelimit:business:${policyName}:${item.dimension}:${digest}`;
      let decision;
      try {
        decision = await this.store.consume(key, item.max, policy.windowMs);
      } catch (error) {
        this.logger.error(
          JSON.stringify({
            event: "business_rate_limit_store_unavailable",
            policy: policyName,
            error_name: error instanceof Error ? error.name : "unknown",
          }),
        );
        throw rateLimitUnavailableException();
      }
      if (!decision.allowed) {
        const retryAfterSeconds = Math.max(1, decision.retryAfterSeconds);
        this.logger.warn(
          JSON.stringify({
            event: "business_rate_limit_rejected",
            policy: policyName,
            dimension: item.dimension,
          }),
        );
        throw new RateLimitExceededException(retryAfterSeconds);
      }
    }
    return true;
  }
}
