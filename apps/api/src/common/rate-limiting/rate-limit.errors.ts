import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from "@nestjs/common";

export class RateLimitExceededException extends HttpException {
  constructor(readonly retryAfterSeconds: number) {
    super(
      { code: "RATE_LIMITED", message: "Too many requests" },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export function rateLimitUnavailableException(): ServiceUnavailableException {
  return new ServiceUnavailableException({
    code: "RATE_LIMIT_UNAVAILABLE",
    message: "This operation is temporarily unavailable",
  });
}
