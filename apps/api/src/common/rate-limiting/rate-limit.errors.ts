import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from "@nestjs/common";

export class RateLimitExceededException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      { code: "RATE_LIMITED", message: "Too many authentication attempts" },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export function rateLimitUnavailableException(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: "RATE_LIMIT_UNAVAILABLE",
    message: "Authentication is temporarily unavailable",
  });
}
