import { Injectable, Logger } from "@nestjs/common";
import type { Job } from "bullmq";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ReportExportStatus } from "../generated/prisma/enums";
import { PrismaService } from "../database/prisma.service";
import { ReportExportStorage } from "../reporting/report-export-storage";
import type { CreateSalesOrderExportDto } from "./sales-order-exports.dto";
import {
  salesOrderExportHeaderRow,
  serializeSalesOrderExportRow,
} from "./sales-order-export-csv";
import {
  activeSalesRequester,
  salesExportScope,
  authorizedSalesWarehouses,
} from "./sales-order-export-access";

export type SalesOrderExportJobData = {
  exportId: string;
  retrySequence: number;
};
const MAX_ATTEMPTS = 3;

@Injectable()
export class SalesOrderExportProcessor {
  private readonly logger = new Logger(SalesOrderExportProcessor.name);
  private readonly maxRows = Number(
    process.env.SALES_ORDER_EXPORT_MAX_ROWS ?? 1_000_000,
  );
  private readonly ttlMs =
    Number(process.env.REPORT_EXPORT_TTL_HOURS ?? 24) * 60 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ReportExportStorage,
  ) {}

  async process(job: Job<SalesOrderExportJobData>) {
    const { exportId, retrySequence } = job.data;
    const record = await this.prisma.salesOrderExport.findUnique({
      where: { id: exportId },
    });
    if (
      !record ||
      record.retrySequence !== retrySequence ||
      (record.status !== ReportExportStatus.PENDING &&
        record.status !== ReportExportStatus.PROCESSING)
    )
      return;
    const context = await activeSalesRequester(
      this.prisma,
      record.organizationId,
      record.requestedByUserId,
    );
    const scope = salesExportScope(record.warehouseScope);
    const currentScope = context
      ? await authorizedSalesWarehouses(this.prisma, context)
      : [];
    if (
      !context ||
      scope.some((warehouseId) => !currentScope.includes(warehouseId))
    ) {
      await this.prisma.salesOrderExport.updateMany({
        where: {
          id: record.id,
          organizationId: record.organizationId,
          retrySequence,
        },
        data: {
          status: ReportExportStatus.FAILED,
          lastError:
            "Requester sales or warehouse access changed before export processing",
        },
      });
      return;
    }
    const filters = record.filters as CreateSalesOrderExportDto;
    const startedAt = new Date();
    await this.prisma.salesOrderExport.update({
      where: { id: record.id },
      data: {
        status: ReportExportStatus.PROCESSING,
        startedAt,
        attemptCount: { increment: 1 },
        lastError: null,
      },
    });

    const directory = await mkdtemp(
      join(tmpdir(), "project-dawn-sales-export-"),
    );
    const localPath = join(directory, `${randomUUID()}.csv`);
    const progress = { rowCount: 0, batchNumber: 0 };
    try {
      const rows = this.csvRows(
        record.id,
        context.organizationId,
        scope,
        filters,
        record.batchSize,
        progress,
      );
      await pipeline(
        Readable.from(rows),
        (await import("node:fs")).createWriteStream(localPath),
      );
      const file = await stat(localPath);
      if (file.size === 0)
        throw new Error("Generated sales order CSV was empty");
      const objectKey = `organizations/${record.organizationId}/sales-order-exports/${record.id}/orders.csv`;
      await this.storage.putFile(objectKey, localPath, file.size);
      await this.prisma.salesOrderExport.update({
        where: { id: record.id },
        data: {
          status: ReportExportStatus.COMPLETED,
          objectKey,
          rowCount: progress.rowCount,
          fileSizeBytes: BigInt(file.size),
          completedAt: new Date(),
          expiresAt: new Date(Date.now() + this.ttlMs),
          lastError: null,
        },
      });
    } catch (cause) {
      const terminal = job.attemptsMade + 1 >= MAX_ATTEMPTS;
      const safeError = terminal
        ? "Export failed after the maximum number of attempts"
        : "Export processing failed and will retry";
      await this.prisma.salesOrderExport.updateMany({
        where: { id: record.id, retrySequence },
        data: {
          status: terminal
            ? ReportExportStatus.FAILED
            : ReportExportStatus.PENDING,
          lastError: safeError,
        },
      });
      this.logger.error(
        JSON.stringify({
          message: safeError,
          exportId: record.id,
          organizationId: record.organizationId,
          attempt: job.attemptsMade + 1,
          error: cause instanceof Error ? cause.name : "unknown",
        }),
      );
      throw cause;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async *csvRows(
    exportId: string,
    organizationId: string,
    warehouseScope: string[],
    filters: CreateSalesOrderExportDto,
    batchSize: number,
    progress: { rowCount: number; batchNumber: number },
  ) {
    yield "\uFEFF";
    yield salesOrderExportHeaderRow();
    while (true) {
      const batchStarted = performance.now();
      const data = await this.fetchBatch(
        organizationId,
        warehouseScope,
        filters,
        batchSize,
        progress.batchNumber,
      );
      const databaseFetchDurationMs = Number(
        (performance.now() - batchStarted).toFixed(3),
      );
      if (!data.length) break;
      progress.batchNumber += 1;
      for (const order of data) {
        progress.rowCount += 1;
        if (progress.rowCount > this.maxRows)
          throw new Error("Sales order export row limit exceeded");
        yield serializeSalesOrderExportRow(order);
      }
      this.logger.log(
        JSON.stringify({
          event: "sales_order_export_batch",
          exportId,
          batchNumber: progress.batchNumber,
          returnedRecords: data.length,
          databaseFetchDurationMs,
          firstOrderId: data[0].id,
          lastOrderId: data.at(-1)!.id,
          cumulativeRecords: progress.rowCount,
        }),
      );
      if (data.length < batchSize) break;
    }
  }

  async fetchBatch(
    organizationId: string,
    warehouseScope: string[],
    filters: CreateSalesOrderExportDto,
    batchSize: number,
    batchNumber: number,
  ) {
    if (!warehouseScope.length) return [];
    return this.prisma.salesOrder.findMany({
      where: {
        organizationId,
        warehouseId: { in: warehouseScope },
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.customerId ? { customerId: filters.customerId } : {}),
        ...(filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
        ...(filters.from || filters.to
          ? {
              orderDate: {
                ...(filters.from ? { gte: new Date(filters.from) } : {}),
                ...(filters.to ? { lte: new Date(filters.to) } : {}),
              },
            }
          : {}),
        ...(filters.q
          ? {
              number: {
                contains: filters.q.trim(),
                mode: "insensitive" as const,
              },
            }
          : {}),
      },
      include: {
        customer: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: batchNumber * batchSize,
      take: batchSize,
    });
  }
}
