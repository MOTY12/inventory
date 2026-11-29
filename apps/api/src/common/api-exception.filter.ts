import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { RateLimitExceededException } from "./rate-limiting/rate-limit.errors";

type RequestWithId = Request & { requestId?: string };
type FieldError = { field: string; messages: string[] };

function statusCodeName(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return "BAD_REQUEST";
    case HttpStatus.UNAUTHORIZED:
      return "UNAUTHORIZED";
    case HttpStatus.FORBIDDEN:
      return "FORBIDDEN";
    case HttpStatus.NOT_FOUND:
      return "NOT_FOUND";
    case HttpStatus.CONFLICT:
      return "CONFLICT";
    case HttpStatus.TOO_MANY_REQUESTS:
      return "RATE_LIMITED";
    default:
      return status >= 500 ? "INTERNAL_SERVER_ERROR" : "REQUEST_FAILED";
  }
}

export function validationExceptionFactory(
  errors: { property: string; constraints?: Record<string, string> }[],
) {
  const fieldErrors: FieldError[] = errors.map((error) => ({
    field: error.property,
    messages: Object.values(error.constraints ?? {}),
  }));

  return new BadRequestException({
    code: "VALIDATION_FAILED",
    message: "Request validation failed",
    field_errors: fieldErrors,
  });
}

export function toApiError(
  exception: unknown,
  requestId: string,
): {
  error: {
    code: string;
    message: string;
    request_id: string;
    field_errors?: FieldError[];
  };
} {
  const status =
    exception instanceof HttpException
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;
  const responseBody =
    exception instanceof HttpException ? exception.getResponse() : undefined;
  const body: Record<string, unknown> =
    typeof responseBody === "object" && responseBody !== null
      ? (responseBody as Record<string, unknown>)
      : {};
  const candidateMessage = "message" in body ? body.message : undefined;
  const message =
    typeof candidateMessage === "string"
      ? candidateMessage
      : status >= 500
        ? "An unexpected error occurred"
        : exception instanceof HttpException
          ? exception.message
          : "An unexpected error occurred";

  return {
    error: {
      code:
        "code" in body && typeof body.code === "string"
          ? body.code
          : statusCodeName(status),
      message,
      request_id: requestId,
      ...(Array.isArray(body.field_errors)
        ? { field_errors: body.field_errors as FieldError[] }
        : {}),
    },
  };
}

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    if (exception instanceof RateLimitExceededException) {
      response.setHeader("Retry-After", exception.retryAfterSeconds);
    }
    if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(
        JSON.stringify({
          message: "Unhandled API exception",
          requestId: request.requestId ?? "unknown",
          errorName: exception instanceof Error ? exception.name : "unknown",
          errorMessage:
            exception instanceof Error ? exception.message : "unknown",
        }),
      );
    }
    response
      .status(status)
      .json(toApiError(exception, request.requestId ?? "unknown"));
  }
}
