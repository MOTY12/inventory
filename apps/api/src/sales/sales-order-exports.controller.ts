import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Response } from "express";
import { pipeline } from "node:stream/promises";
import { AccessTokenGuard } from "../identity/access-token.guard";
import {
  OrganizationContextGuard,
  OrganizationRequest,
} from "../organizations/organization-context.guard";
import {
  RequireCapabilities,
  RoleCapabilityGuard,
} from "../organizations/access-policy";
import { PaginationQueryDto } from "../common/pagination-query.dto";
import {
  BusinessRateLimit,
  BusinessRateLimitGuard,
} from "../common/rate-limiting/business-rate-limit.guard";
import { CreateSalesOrderExportDto } from "./sales-order-exports.dto";
import { SalesOrderExportsService } from "./sales-order-exports.service";

@ApiTags("sales-order-exports")
@ApiBearerAuth()
@Controller("organizations/current/sales/order-exports")
@UseGuards(AccessTokenGuard, OrganizationContextGuard, RoleCapabilityGuard)
@RequireCapabilities("sales:read")
export class SalesOrderExportsController {
  constructor(private readonly exports: SalesOrderExportsService) {}

  @Post()
  @UseGuards(BusinessRateLimitGuard)
  @BusinessRateLimit("reportExportCreate")
  @ApiOperation({ summary: "Queue a private sales-order CSV export" })
  create(
    @Body() body: CreateSalesOrderExportDto,
    @Headers("idempotency-key") key: string,
    @Req() request: OrganizationRequest,
  ) {
    return this.exports.create(request.organization!, body, key);
  }

  @Get()
  @ApiOperation({
    summary: "List sales-order exports in the active organization",
  })
  list(
    @Query() query: PaginationQueryDto,
    @Req() request: OrganizationRequest,
  ) {
    return this.exports.list(
      request.organization!,
      query.page,
      query.page_size,
    );
  }

  @Get(":exportId/download")
  async download(
    @Param("exportId", ParseUUIDPipe) id: string,
    @Req() request: OrganizationRequest,
    @Res() response: Response,
  ) {
    const { file, filename } = await this.exports.download(
      request.organization!,
      id,
    );
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename}"`,
    );
    response.setHeader("Cache-Control", "private, no-store");
    if (file.contentLength !== undefined)
      response.setHeader("Content-Length", file.contentLength);
    await pipeline(file.body, response);
  }

  @Post(":exportId/retry")
  @UseGuards(BusinessRateLimitGuard)
  @BusinessRateLimit("reportExportRetry")
  retry(
    @Param("exportId", ParseUUIDPipe) id: string,
    @Req() request: OrganizationRequest,
  ) {
    return this.exports.retry(request.organization!, id);
  }

  @Get(":exportId")
  get(
    @Param("exportId", ParseUUIDPipe) id: string,
    @Req() request: OrganizationRequest,
  ) {
    return this.exports.get(request.organization!, id);
  }
}
