import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { Queue, Worker } from "bullmq";
import {
  ReportExportStatus,
  SalesOrderExportStage,
} from "../generated/prisma/enums";
import { PrismaService } from "../database/prisma.service";
import { roleHasCapability } from "../organizations/access-policy";
import type { OrganizationContext } from "../organizations/organization-context.guard";
import {
  MissingReportExportObjectError,
  ReportExportStorage,
} from "../reporting/report-export-storage";
import { CreateSalesOrderExportDto } from "./sales-order-exports.dto";
import {
  SalesOrderExportProcessor,
  type SalesOrderExportJobData,
} from "./sales-order-export.processor";
import {
  activeSalesRequester,
  authorizedSalesWarehouses,
  salesExportScope,
} from "./sales-order-export-access";

const QUEUE_BASE_NAME = "project-dawn-sales-order-exports";

export function projectDawnExportQueueName(
  env: NodeJS.ProcessEnv = process.env,
) {
  const namespace = (
    env.PROJECT_DAWN_QUEUE_NAMESPACE?.trim() ||
    env.NODE_ENV ||
    "local"
  ).toLowerCase();
  if (!/^[a-z0-9_-]{1,40}$/.test(namespace))
    throw new Error(
      "PROJECT_DAWN_QUEUE_NAMESPACE must be 1-40 letters, numbers, hyphens, or underscores",
    );
  return `${namespace}-${QUEUE_BASE_NAME}`;
}

@Injectable()
export class SalesOrderExportsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SalesOrderExportsService.name);
  private queue?: Queue<SalesOrderExportJobData>;
  private worker?: Worker<SalesOrderExportJobData>;
  private dispatchTimer?: NodeJS.Timeout;
  private cleanupTimer?: NodeJS.Timeout;
  private dispatching = false;
  private schemaAvailable = false;
  private readonly redis = {
    host: process.env.REDIS_HOST ?? "127.0.0.1",
    port: Number(process.env.REDIS_PORT ?? 6379),
    password: process.env.REDIS_PASSWORD,
    maxRetriesPerRequest: null,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly processor: SalesOrderExportProcessor,
    private readonly storage: ReportExportStorage,
  ) {}

  onModuleInit() {
    if (!this.enabled() || process.env.DATABASE_CONNECT_ON_STARTUP === "false")
      return;
    return this.initializeWorker();
  }

  private async initializeWorker() {
    if (!(await this.hasExportSchema())) {
      this.logger.warn(
        "Sales-order exports are unavailable because the sales_order_exports migration is not applied",
      );
      return;
    }
    this.schemaAvailable = true;
    if (
      process.env.SALES_ORDER_EXPORT_WORKER_ENABLED === "false" ||
      process.env.REPORT_EXPORT_WORKER_ENABLED === "false"
    )
      return;
    const queueName = projectDawnExportQueueName();
    this.queue = new Queue<SalesOrderExportJobData>(queueName, {
      connection: this.redis,
    });
    this.queue.on("error", (error) =>
      this.logger.error(`Export queue error: ${error.message}`),
    );
    this.worker = new Worker(queueName, (job) => this.processor.process(job), {
      connection: this.redis,
      concurrency: 1,
    });
    this.worker.on("error", (error) =>
      this.logger.error(`Export worker error: ${error.message}`),
    );
    this.dispatchTimer = setInterval(() => void this.dispatchPending(), 5_000);
    this.cleanupTimer = setInterval(
      () => void this.cleanupExpired(),
      60 * 60 * 1000,
    );
    void this.dispatchPending();
    void this.cleanupExpired();
  }

  private async hasExportSchema() {
    try {
      const rows = await this.prisma.$queryRaw<
        { table_name: string | null }[]
      >`SELECT to_regclass(current_schema() || '.sales_order_exports')::text AS table_name`;
      return Boolean(rows[0]?.table_name);
    } catch (error) {
      this.logger.warn(
        `Could not verify sales-order export schema: ${error instanceof Error ? error.message : "unknown"}`,
      );
      return false;
    }
  }

  async onModuleDestroy() {
    if (this.dispatchTimer) clearInterval(this.dispatchTimer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    await this.worker?.close();
    await this.queue?.close();
  }

  async create(
    context: OrganizationContext,
    dto: CreateSalesOrderExportDto,
    idempotencyKey: string,
  ) {
    this.requireEnabled();
    if (!idempotencyKey || idempotencyKey.length > 160)
      throw new BadRequestException(
        "A valid Idempotency-Key header is required",
      );
    if (dto.from && dto.to && new Date(dto.from) > new Date(dto.to))
      throw new BadRequestException("from must be on or before to");
    const scope = await authorizedSalesWarehouses(this.prisma, context);
    if (dto.warehouseId && !scope.includes(dto.warehouseId))
      throw new ForbiddenException("Warehouse is outside your access scope");
    const warehouseScope = dto.warehouseId ? [dto.warehouseId] : scope;
    const filters = this.normalizeFilters(dto);
    const payloadHash = createHash("sha256")
      .update(JSON.stringify({ filters, warehouseScope }))
      .digest("hex");
    let row = await this.prisma.salesOrderExport.findUnique({
      where: {
        organizationId_idempotencyKey: {
          organizationId: context.organizationId,
          idempotencyKey,
        },
      },
    });
    if (row) {
      if (row.payloadHash !== payloadHash)
        throw new ConflictException(
          "Idempotency key was already used for a different export",
        );
    } else {
      try {
        row = await this.prisma.salesOrderExport.create({
          data: {
            organizationId: context.organizationId,
            requestedByUserId: context.userId,
            idempotencyKey,
            payloadHash,
            filters,
            warehouseScope,
            batchSize: this.batchSize(),
          },
        });
      } catch (error) {
        if (!this.isUniqueViolation(error)) throw error;
        row = await this.prisma.salesOrderExport.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: context.organizationId,
              idempotencyKey,
            },
          },
        });
        if (!row || row.payloadHash !== payloadHash)
          throw new ConflictException(
            "Idempotency key was already used for a different export",
          );
      }
    }
    if (row.status === ReportExportStatus.PENDING)
      await this.enqueue(row.id, row.retrySequence);
    return this.serialize(row);
  }

  async list(context: OrganizationContext, page = 1, pageSize = 25) {
    this.requireEnabled();
    const pageNumber = Math.max(1, Math.trunc(page));
    const limit = Math.min(100, Math.max(1, Math.trunc(pageSize)));
    const rows = await this.prisma.salesOrderExport.findMany({
      where: { organizationId: context.organizationId },
      orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        requestedByUserId: true,
        warehouseScope: true,
      },
    });
    const userIds = [...new Set(rows.map((row) => row.requestedByUserId))];
    const [memberships, activeWarehouses, currentScope] = await Promise.all([
      this.prisma.membership.findMany({
        where: {
          organizationId: context.organizationId,
          userId: { in: userIds },
          status: "ACTIVE",
          user: { status: "ACTIVE" },
        },
        select: { userId: true, role: true },
      }),
      this.prisma.warehouse.findMany({
        where: {
          organizationId: context.organizationId,
          status: "ACTIVE",
        },
        select: { id: true },
      }),
      authorizedSalesWarehouses(this.prisma, context),
    ]);
    const membershipByUser = new Map(
      memberships.map((membership) => [membership.userId, membership]),
    );
    const grants = await this.prisma.membershipWarehouseGrant.findMany({
      where: {
        organizationId: context.organizationId,
        userId: { in: userIds },
        warehouse: { status: "ACTIVE" },
      },
      select: { userId: true, warehouseId: true },
    });
    const grantSetByUser = new Map<string, Set<string>>();
    for (const grant of grants) {
      const grantSet = grantSetByUser.get(grant.userId) ?? new Set<string>();
      grantSet.add(grant.warehouseId);
      grantSetByUser.set(grant.userId, grantSet);
    }
    const allActiveWarehouseIds = new Set(activeWarehouses.map(({ id }) => id));
    const currentWarehouseIds = new Set(currentScope);
    const visibleIds: string[] = [];
    for (const row of rows) {
      const requester = membershipByUser.get(row.requestedByUserId);
      if (!requester || !roleHasCapability(requester.role, "sales:read"))
        continue;
      const requesterWarehouseIds =
        requester.role === "OWNER" || requester.role === "ADMIN"
          ? allActiveWarehouseIds
          : (grantSetByUser.get(row.requestedByUserId) ?? new Set<string>());
      if (
        !Array.isArray(row.warehouseScope) ||
        row.warehouseScope.some(
          (warehouseId) => typeof warehouseId !== "string",
        )
      )
        continue;
      const savedScope = this.readScope(row.warehouseScope);
      if (
        savedScope.some(
          (warehouseId) =>
            !requesterWarehouseIds.has(warehouseId) ||
            !currentWarehouseIds.has(warehouseId),
        )
      )
        continue;
      visibleIds.push(row.id);
    }
    const total = visibleIds.length;
    const pageIds = visibleIds.slice(
      (pageNumber - 1) * limit,
      pageNumber * limit,
    );
    const pageRows = pageIds.length
      ? await this.prisma.salesOrderExport.findMany({
          where: {
            organizationId: context.organizationId,
            id: { in: pageIds },
          },
          orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
        })
      : [];
    return {
      data: pageRows.map((row) => this.serialize(row)),
      total,
      page: pageNumber,
      page_size: limit,
    };
  }

  async get(context: OrganizationContext, exportId: string) {
    const row = await this.find(context, exportId);
    await this.assertAccessible(context, row);
    return this.serialize(row);
  }

  async download(context: OrganizationContext, exportId: string) {
    const row = await this.find(context, exportId);
    await this.assertAccessible(context, row);
    if (
      row.status !== ReportExportStatus.COMPLETED ||
      !row.objectKey ||
      !row.expiresAt ||
      row.expiresAt <= new Date()
    )
      throw new NotFoundException("Completed export is unavailable or expired");
    try {
      const file = await this.storage.open(row.objectKey);
      return { file, filename: `sales-orders-${row.id}.csv` };
    } catch (error) {
      if (!(error instanceof MissingReportExportObjectError)) throw error;
      await this.prisma.salesOrderExport.updateMany({
        where: {
          id: row.id,
          organizationId: context.organizationId,
          objectKey: row.objectKey,
        },
        data: {
          status: ReportExportStatus.FAILED,
          objectKey: null,
          lastError: "Export artifact is missing from object storage",
        },
      });
      throw new NotFoundException("The completed export file is unavailable");
    }
  }

  async retry(context: OrganizationContext, exportId: string) {
    const row = await this.find(context, exportId);
    await this.assertAccessible(context, row);
    if (row.status !== ReportExportStatus.FAILED)
      throw new ConflictException("Only failed exports can be retried");
    const updated = await this.prisma.salesOrderExport.updateMany({
      where: {
        id: row.id,
        organizationId: context.organizationId,
        status: ReportExportStatus.FAILED,
      },
      data: {
        status: ReportExportStatus.PENDING,
        progressStage: SalesOrderExportStage.PREPARING,
        startedAt: null,
        completedAt: null,
        rowCount: 0,
        totalRecordCount: null,
        completedBatches: 0,
        fileSizeBytes: null,
        objectKey: null,
        expiresAt: null,
        retrySequence: { increment: 1 },
        attemptCount: 0,
        lastError: null,
      },
    });
    if (!updated.count)
      throw new ConflictException("Export retry state changed");
    const current = await this.find(context, exportId);
    await this.enqueue(current.id, current.retrySequence);
    return this.serialize(current);
  }

  async assertAccessible(
    context: OrganizationContext,
    row: { requestedByUserId: string; warehouseScope: unknown },
  ) {
    const requester = await activeSalesRequester(
      this.prisma,
      context.organizationId,
      row.requestedByUserId,
    );
    const downloader = await activeSalesRequester(
      this.prisma,
      context.organizationId,
      context.userId,
    );
    if (!requester || !downloader)
      throw new ForbiddenException(
        "Sales order export access is no longer available",
      );
    const saved = this.readScope(row.warehouseScope);
    const requesterScope = await authorizedSalesWarehouses(
      this.prisma,
      requester,
    );
    if (saved.some((warehouseId) => !requesterScope.includes(warehouseId)))
      throw new ForbiddenException(
        "Export requester warehouse access has changed",
      );
    const current = await authorizedSalesWarehouses(this.prisma, context);
    if (saved.some((warehouseId) => !current.includes(warehouseId)))
      throw new ForbiddenException(
        "Warehouse access for this export has changed",
      );
  }

  async dispatchPending() {
    if (!this.queue || this.dispatching) return;
    this.dispatching = true;
    try {
      const pending = await this.prisma.salesOrderExport.findMany({
        where: { status: ReportExportStatus.PENDING },
        orderBy: { requestedAt: "asc" },
        take: 100,
        select: { id: true, retrySequence: true },
      });
      for (const row of pending) await this.enqueue(row.id, row.retrySequence);
    } catch (error) {
      this.logger.error(
        `Could not dispatch pending sales-order exports: ${error instanceof Error ? error.message : "unknown"}`,
      );
    } finally {
      this.dispatching = false;
    }
  }

  private async cleanupExpired() {
    try {
      const now = new Date();
      const expired = await this.prisma.salesOrderExport.findMany({
        where: {
          status: ReportExportStatus.COMPLETED,
          expiresAt: { lte: now },
          objectKey: { not: null },
        },
        orderBy: { expiresAt: "asc" },
        take: 50,
        select: { id: true, objectKey: true },
      });
      for (const row of expired) {
        if (!row.objectKey) continue;
        try {
          await this.storage.delete(row.objectKey);
          await this.prisma.salesOrderExport.updateMany({
            where: {
              id: row.id,
              status: ReportExportStatus.COMPLETED,
              expiresAt: { lte: now },
            },
            data: { status: ReportExportStatus.EXPIRED, objectKey: null },
          });
        } catch (error) {
          this.logger.error(
            `Expired sales-order export cleanup failed: ${error instanceof Error ? error.message : "unknown"}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Could not scan for expired sales-order exports: ${error instanceof Error ? error.message : "unknown"}`,
      );
    }
  }

  private async enqueue(exportId: string, retrySequence: number) {
    if (!this.queue) return;
    await this.queue.add(
      "generate",
      { exportId, retrySequence },
      {
        jobId: `${exportId}-${retrySequence}`,
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    );
  }

  async find(context: OrganizationContext, exportId: string) {
    this.requireEnabled();
    const row = await this.prisma.salesOrderExport.findFirst({
      where: { id: exportId, organizationId: context.organizationId },
    });
    if (!row) throw new NotFoundException("Sales order export not found");
    return row;
  }

  readScope(value: unknown): string[] {
    return salesExportScope(value);
  }

  readFilters(value: unknown): CreateSalesOrderExportDto {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return value as CreateSalesOrderExportDto;
  }

  private normalizeFilters(dto: CreateSalesOrderExportDto) {
    return Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
  }

  private batchSize() {
    const raw = process.env.SALES_ORDER_EXPORT_BATCH_SIZE;
    if (!raw) return 500;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 5000)
      throw new Error(
        "SALES_ORDER_EXPORT_BATCH_SIZE must be an integer from 1 to 5000",
      );
    return value;
  }

  private enabled() {
    return process.env.PROJECT_DAWN_SALES_ORDER_EXPORT_ENABLED === "true";
  }

  private requireEnabled() {
    if (!this.enabled())
      throw new ForbiddenException(
        "Project Dawn sales-order export is disabled",
      );
    if (!this.schemaAvailable)
      throw new ServiceUnavailableException({
        code: "SALES_ORDER_EXPORT_SCHEMA_UNAVAILABLE",
        message:
          "Sales-order exports are unavailable until their database migration is applied",
      });
  }

  private isUniqueViolation(error: unknown) {
    return Boolean(
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002",
    );
  }

  private serialize(row: {
    id: string;
    status: ReportExportStatus;
    filters: unknown;
    warehouseScope: unknown;
    batchSize: number;
    rowCount: number | null;
    totalRecordCount: number | null;
    completedBatches: number;
    progressStage: SalesOrderExportStage;
    fileSizeBytes: bigint | null;
    lastError: string | null;
    requestedAt: Date;
    startedAt: Date | null;
    completedAt: Date | null;
    expiresAt: Date | null;
  }) {
    const processedRecords = row.rowCount ?? 0;
    const totalRecords = row.totalRecordCount;
    const progressPercentage =
      row.status === ReportExportStatus.COMPLETED ||
      row.status === ReportExportStatus.EXPIRED
        ? 100
        : totalRecords && totalRecords > 0
          ? Math.min(99, (processedRecords / totalRecords) * 100)
          : 0;
    const endedAt = row.completedAt ?? new Date();
    const elapsedMs = row.startedAt
      ? Math.max(0, endedAt.getTime() - row.startedAt.getTime())
      : 0;
    return {
      id: row.id,
      status: row.status,
      filters: row.filters,
      warehouse_scope: this.readScope(row.warehouseScope),
      batch_size: row.batchSize,
      row_count: row.rowCount,
      processed_records: processedRecords,
      total_record_count: totalRecords,
      expected_batch_count:
        totalRecords === null ? null : Math.ceil(totalRecords / row.batchSize),
      completed_batch_count: row.completedBatches,
      progress_percentage: progressPercentage,
      progress_stage: row.progressStage,
      elapsed_ms: elapsedMs,
      record_count_changed:
        (row.status === ReportExportStatus.COMPLETED ||
          row.status === ReportExportStatus.EXPIRED) &&
        totalRecords !== null &&
        processedRecords !== totalRecords,
      file_size_bytes: row.fileSizeBytes?.toString() ?? null,
      last_error: row.lastError,
      requested_at: row.requestedAt.toISOString(),
      started_at: row.startedAt?.toISOString() ?? null,
      completed_at: row.completedAt?.toISOString() ?? null,
      expires_at: row.expiresAt?.toISOString() ?? null,
    };
  }
}
