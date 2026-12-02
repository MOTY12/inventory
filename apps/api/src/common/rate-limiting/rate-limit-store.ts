export const RATE_LIMIT_STORE = Symbol("RATE_LIMIT_STORE");
export const RATE_LIMIT_CONFIG = Symbol("RATE_LIMIT_CONFIG");

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimitStore {
  consume(
    key: string,
    max: number,
    windowMs: number,
  ): Promise<RateLimitDecision>;
  close(): Promise<void>;
}
