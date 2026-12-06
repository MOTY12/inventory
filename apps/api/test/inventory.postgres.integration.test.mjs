import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "pg";
import test from "node:test";
import "dotenv/config";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Queue, Worker } from "bullmq";
import { Prisma } from "../dist/generated/prisma/client.js";
import { PrismaService } from "../dist/database/prisma.service.js";
import { CatalogService } from "../dist/catalog/catalog.service.js";
import { LocationsService } from "../dist/locations/locations.service.js";
import { InventoryPostingService } from "../dist/inventory/inventory-posting.service.js";
import { InventoryReadService } from "../dist/inventory/inventory-read.service.js";
import { StockAdjustmentsService } from "../dist/inventory/adjustments.service.js";
import { SuppliersService } from "../dist/procurement/suppliers.service.js";
import { PurchaseOrdersService } from "../dist/procurement/purchase-orders.service.js";
import { StockTransfersService } from "../dist/inventory/transfers.service.js";
import { CustomersService } from "../dist/sales/customers.service.js";
import { SalesOrdersService } from "../dist/sales/sales-orders.service.js";
import { ImportsService } from "../dist/imports/imports.service.js";
import { ReorderingService } from "../dist/inventory/reordering/reordering.service.js";
import { ReportingService } from "../dist/reporting/reporting.service.js";
import { ReportExportsService } from "../dist/reporting/report-exports.service.js";
import { ReportExportProcessor } from "../dist/reporting/report-export.processor.js";
import {
  MissingReportExportObjectError,
  ReportExportStorage,
} from "../dist/reporting/report-export-storage.js";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "1";

test(
  "isolated PostgreSQL catalog, supplier, ledger, balance, and adjustment integration",
  {
    skip:
      !enabled &&
      "Set RUN_POSTGRES_INTEGRATION=1 to use an isolated PostgreSQL schema",
  },
  async (t) => {
    assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required");
    const schema = `inventory_it_${randomUUID().replaceAll("-", "")}`;
    const baseUrl = process.env.DATABASE_URL;
    const baseSchema = process.env.DATABASE_SCHEMA;
    const testUrl = new URL(baseUrl);
    testUrl.searchParams.set("schema", schema);
    testUrl.searchParams.set("options", `-c search_path=${schema}`);
    const admin = new Client({ connectionString: process.env.DATABASE_URL });
    await admin.connect();
    await admin.query(`CREATE SCHEMA "${schema}"`);
    let prisma;
    try {
      execFileSync(
        "node_modules/.bin/prisma",
        ["migrate", "deploy", "--config", "prisma.config.ts"],
        {
          cwd: process.cwd(),
          env: { ...process.env, DATABASE_URL: testUrl.toString() },
          stdio: "pipe",
        },
      );
      process.env.DATABASE_URL = testUrl.toString();
      process.env.DATABASE_SCHEMA = schema;
      prisma = new PrismaService();
      await prisma.onModuleInit();
      const activeSchema =
        await prisma.$queryRaw`SELECT current_schema() AS schema`;
      assert.equal(activeSchema[0].schema, schema);

      const ownerA = await seedOwner(prisma, "tenant-a");
      const ownerB = await seedOwner(prisma, "tenant-b");
      const locations = new LocationsService(prisma);
      const catalog = new CatalogService(prisma);
      const inventory = new InventoryPostingService(prisma);
      const read = new InventoryReadService(prisma);
      const adjustments = new StockAdjustmentsService(prisma, inventory);
      const suppliers = new SuppliersService(prisma);
      const purchaseOrders = new PurchaseOrdersService(prisma, inventory);
      const transfers = new StockTransfersService(prisma, inventory);
      const customers = new CustomersService(prisma);
      const salesOrders = new SalesOrdersService(prisma, inventory);
      const imports = new ImportsService(prisma, catalog, inventory);
      const reordering = new ReorderingService(prisma);
      const reports = new ReportingService(prisma, reordering);
      const contextA = ownerA.context;
      const contextB = ownerB.context;
      const branch = await locations.createBranch(contextA, ownerA.userId, {
        name: "Test Branch",
      });
      const warehouse = await locations.createWarehouse(
        contextA,
        ownerA.userId,
        { branchId: branch.id, name: "Test Warehouse", code: "IT-01" },
      );
      const unit = await catalog.createUnit(contextA, ownerA.userId, {
        code: "PCS",
        name: "Pieces",
        precision: 0,
      });
      const pack = await catalog.createUnit(contextA, ownerA.userId, {
        code: "PACK",
        name: "Pack",
        precision: 0,
      });
      const product = await catalog.createProduct(contextA, ownerA.userId, {
        name: "Integration item",
        sku: `IT-${randomUUID()}`,
        barcode: `BC-${randomUUID()}`,
        baseUnitId: unit.id,
        defaultCost: "1.2500",
        costCurrency: "NGN",
        defaultSalePrice: "3.5000",
        saleCurrency: "NGN",
      });
      const foreignUnit = await catalog.createUnit(contextB, ownerB.userId, {
        code: "PCS",
        name: "Pieces",
        precision: 0,
      });
      const foreignProduct = await catalog.createProduct(
        contextB,
        ownerB.userId,
        {
          name: "Foreign item",
          sku: `FOREIGN-${randomUUID()}`,
          baseUnitId: foreignUnit.id,
        },
      );

      await t.test(
        "reports reconcile historical WAC, filters, tenant scope, and stable pagination",
        async (testContext) => {
          const reportProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Report valuation item",
              sku: `REPORT-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          const openingDocumentId = randomUUID();
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `report-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: reportProduct.id,
              documentType: "OPENING_BALANCE",
              documentId: openingDocumentId,
              movementType: "OPENING_BALANCE",
              quantityDelta: "10",
              costPerBaseUnit: "2.0000",
              costCurrency: "NGN",
            },
          );
          const opening = await prisma.stockMovement.findFirstOrThrow({
            where: {
              organizationId: contextA.organizationId,
              documentId: openingDocumentId,
            },
          });
          await new Promise((resolve) => setTimeout(resolve, 15));
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `report-receipt-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: reportProduct.id,
              documentType: "GOODS_RECEIPT",
              documentId: randomUUID(),
              movementType: "RECEIPT",
              quantityDelta: "10",
              costPerBaseUnit: "4.0000",
              costCurrency: "NGN",
            },
          );
          const reportCustomer = await customers.create(
            contextA,
            ownerA.userId,
            { name: `Report customer ${randomUUID()}` },
          );
          const reportOrder = await salesOrders.create(
            contextA,
            ownerA.userId,
            {
              customerId: reportCustomer.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                {
                  productId: reportProduct.id,
                  quantity: "5",
                  unitPrice: "1.0000",
                },
              ],
            },
            `report-reservation-${randomUUID()}`,
          );
          await salesOrders.confirm(
            contextA,
            ownerA.userId,
            reportOrder.id,
            `report-reservation-confirm-${randomUUID()}`,
          );

          const historical = await reports.valuation(contextA, {
            page: 1,
            page_size: 25,
            product_id: reportProduct.id,
            as_of: opening.occurredAt.toISOString(),
          });
          assert.equal(historical.total, 1);
          assert.equal(historical.data[0].quantity_on_hand.toString(), "10");
          assert.equal(historical.data[0].average_unit_cost.toString(), "2");
          assert.equal(historical.data[0].inventory_value.toString(), "20");

          const valuation = await reports.valuation(contextA, {
            page: 1,
            page_size: 25,
            product_id: reportProduct.id,
          });
          assert.equal(valuation.total, 1);
          assert.equal(valuation.data[0].quantity_on_hand.toString(), "20");
          assert.equal(valuation.data[0].average_unit_cost.toString(), "3");
          assert.equal(valuation.data[0].inventory_value.toString(), "60");
          assert.equal(
            valuation.totals.inventory_value_by_currency[0].inventory_value.toString(),
            "60",
          );

          const summary = await reports.inventorySummary(contextA, {
            page: 1,
            page_size: 25,
            product_id: reportProduct.id,
          });
          assert.equal(summary.totals.on_hand.toString(), "20");
          assert.equal(summary.totals.reserved.toString(), "5");
          assert.equal(summary.totals.available.toString(), "15");
          assert.equal(summary.by_warehouse[0].on_hand.toString(), "20");
          assert.equal(summary.by_category[0].on_hand.toString(), "20");

          const movements = await reports.movements(contextA, {
            page: 1,
            page_size: 2,
            product_id: reportProduct.id,
            movement_type: "RECEIPT",
          });
          assert.equal(movements.total, 1);
          assert.equal(movements.data[0].quantityIn.toString(), "10");
          assert.equal(
            movements.data[0].relatedTransaction.documentType,
            "GOODS_RECEIPT",
          );

          await reordering.create(contextA, ownerA.userId, {
            productId: reportProduct.id,
            warehouseId: warehouse.id,
            minimumQuantity: "18",
            targetQuantity: "30",
          });
          const lowStock = await reports.lowStock(contextA, {
            page: 1,
            page_size: 25,
            product_id: reportProduct.id,
          });
          assert.equal(lowStock.total, 1);
          assert.equal(lowStock.data[0].availableQuantity.toString(), "15");
          assert.equal(lowStock.data[0].suggestedQuantity.toString(), "15");
          const summaryWithAlert = await reports.inventorySummary(contextA, {
            page: 1,
            page_size: 25,
            product_id: reportProduct.id,
          });
          assert.equal(summaryWithAlert.totals.current_low_stock_products, 1);

          const exportStorage = new ReportExportStorage();
          try {
            const processor = new ReportExportProcessor(
              prisma,
              reports,
              exportStorage,
            );
            let exportService = new ReportExportsService(
              prisma,
              reports,
              processor,
              exportStorage,
            );
            await exportService.onModuleInit();
            try {
              const createAndDownload = async (reportType, filters, key) => {
                const exportJob = await exportService.create(
                  contextA,
                  { report_type: reportType, filters },
                  `integration-export-${key}-${randomUUID()}`,
                );
                let completed;
                for (let attempt = 0; attempt < 300; attempt += 1) {
                  completed = await prisma.reportExport.findUniqueOrThrow({
                    where: { id: exportJob.id },
                  });
                  if (["COMPLETED", "FAILED"].includes(completed.status)) break;
                  await new Promise((resolve) => setTimeout(resolve, 100));
                }
                assert.equal(
                  completed.status,
                  "COMPLETED",
                  completed.lastError,
                );
                assert.ok(completed.expiresAt > new Date());
                const { file } = await exportService.download(
                  contextA,
                  exportJob.id,
                );
                const csv = await new Response(file.body).text();
                assert.equal(
                  completed.rowCount,
                  csv.trim().split("\r\n").length - 1,
                );
                return { completed, csv };
              };

              const reportSupplier = await suppliers.create(
                contextA,
                ownerA.userId,
                { name: `Report supplier ${randomUUID()}` },
              );
              const purchasingReportProduct = await catalog.createProduct(
                contextA,
                ownerA.userId,
                {
                  name: "Report purchasing item",
                  sku: `REPORT-PURCHASE-${randomUUID()}`,
                  baseUnitId: unit.id,
                },
              );
              const reportPurchaseOrder = await purchaseOrders.create(
                contextA,
                ownerA.userId,
                {
                  supplierId: reportSupplier.id,
                  warehouseId: warehouse.id,
                  currency: "NGN",
                  lines: [
                    {
                      productId: purchasingReportProduct.id,
                      unitId: unit.id,
                      quantity: "10",
                      unitCost: "2.5000",
                    },
                  ],
                },
              );
              await purchaseOrders.submit(
                contextA,
                ownerA.userId,
                reportPurchaseOrder.id,
              );
              await purchaseOrders.receive(
                contextA,
                ownerA.userId,
                reportPurchaseOrder.id,
                `report-purchase-first-${randomUUID()}`,
                {
                  lines: [
                    {
                      purchaseOrderLineId: reportPurchaseOrder.lines[0].id,
                      quantity: "4",
                    },
                  ],
                },
              );
              await purchaseOrders.receive(
                contextA,
                ownerA.userId,
                reportPurchaseOrder.id,
                `report-purchase-second-${randomUUID()}`,
                {
                  lines: [
                    {
                      purchaseOrderLineId: reportPurchaseOrder.lines[0].id,
                      quantity: "6",
                    },
                  ],
                },
              );

              const reportFilters = {
                page: 1,
                page_size: 25,
                product_id: reportProduct.id,
                warehouse_id: warehouse.id,
                currency: "NGN",
              };
              const purchaseRows = await reports.purchaseProductPerformance(
                contextA,
                {
                  ...reportFilters,
                  product_id: purchasingReportProduct.id,
                  supplier_id: reportSupplier.id,
                },
              );
              assert.equal(purchaseRows.total, 1);
              assert.deepEqual(
                [
                  String(purchaseRows.data[0].ordered_quantity),
                  String(purchaseRows.data[0].received_quantity),
                  String(purchaseRows.data[0].outstanding_quantity),
                  String(purchaseRows.data[0].order_value),
                  String(purchaseRows.data[0].received_value),
                  String(purchaseRows.data[0].outstanding_value),
                ],
                ["10", "10", "0", "25", "25", "0"],
              );
              const supplierRows = await reports.supplierPerformance(contextA, {
                page: 1,
                page_size: 25,
                supplier_id: reportSupplier.id,
                warehouse_id: warehouse.id,
                currency: "NGN",
              });
              assert.equal(supplierRows.total, 1);
              assert.deepEqual(
                [
                  supplierRows.data[0].purchase_order_count,
                  supplierRows.data[0].fully_received_purchase_orders,
                  String(supplierRows.data[0].ordered_value),
                  String(supplierRows.data[0].received_value),
                  String(supplierRows.data[0].outstanding_order_value),
                ],
                [1, 1, "25", "25", "0"],
              );

              const salesProductsCsv = await createAndDownload(
                "SALES_PRODUCTS",
                reportFilters,
                "sales-products",
              );
              assert.match(salesProductsCsv.csv, /"NGN","PCS",1,5,0,0,5,0,0,0/);
              const salesCustomersCsv = await createAndDownload(
                "SALES_CUSTOMERS",
                {
                  page: 1,
                  page_size: 25,
                  customer_id: reportCustomer.id,
                  warehouse_id: warehouse.id,
                  currency: "NGN",
                },
                "sales-customers",
              );
              assert.match(salesCustomersCsv.csv, /"NGN",1,1,0,5,0,0,0,0,/);
              const purchaseProductsCsv = await createAndDownload(
                "PURCHASE_PRODUCTS",
                {
                  ...reportFilters,
                  product_id: purchasingReportProduct.id,
                  supplier_id: reportSupplier.id,
                },
                "purchase-products",
              );
              assert.match(
                purchaseProductsCsv.csv,
                /"NGN","PCS",1,10,10,0,25,25,0/,
              );
              const purchaseSuppliersCsv = await createAndDownload(
                "PURCHASE_SUPPLIERS",
                {
                  page: 1,
                  page_size: 25,
                  supplier_id: reportSupplier.id,
                  warehouse_id: warehouse.id,
                  currency: "NGN",
                },
                "purchase-suppliers",
              );
              assert.match(
                purchaseSuppliersCsv.csv,
                /"NGN",1,0,0,1,0,25,25,0,/,
              );

              const summaryExport = await createAndDownload(
                "INVENTORY_SUMMARY",
                { product_id: reportProduct.id, warehouse_id: warehouse.id },
                "summary",
              );
              assert.match(summaryExport.csv, /Report valuation item/);
              assert.match(summaryExport.csv, /20,5,15,3,"NGN",60/);

              const exportSecondWarehouse = await locations.createWarehouse(
                contextA,
                ownerA.userId,
                {
                  branchId: branch.id,
                  name: "Report export ordering warehouse",
                  code: `EXP-${randomUUID().slice(0, 8)}`,
                },
              );
              await inventory.postWarehouseMovement(
                contextA,
                ownerA.userId,
                `report-export-order-${randomUUID()}`,
                {
                  warehouseId: exportSecondWarehouse.id,
                  productId: reportProduct.id,
                  documentType: "OPENING_BALANCE",
                  documentId: randomUUID(),
                  movementType: "OPENING_BALANCE",
                  quantityDelta: "1",
                  costPerBaseUnit: "5.0000",
                  costCurrency: "NGN",
                },
              );
              const usdProduct = await catalog.createProduct(
                contextA,
                ownerA.userId,
                {
                  name: "Report USD item",
                  sku: `REPORT-USD-${randomUUID()}`,
                  baseUnitId: unit.id,
                },
              );
              await inventory.postWarehouseMovement(
                contextA,
                ownerA.userId,
                `report-export-usd-${randomUUID()}`,
                {
                  warehouseId: exportSecondWarehouse.id,
                  productId: usdProduct.id,
                  documentType: "OPENING_BALANCE",
                  documentId: randomUUID(),
                  movementType: "OPENING_BALANCE",
                  quantityDelta: "2",
                  costPerBaseUnit: "1.2500",
                  costCurrency: "USD",
                },
              );
              const movementsExport = await createAndDownload(
                "MOVEMENTS",
                { product_id: reportProduct.id },
                "movements",
              );
              const matchingMovements = await reports.movements(contextA, {
                page: 1,
                page_size: 100,
                product_id: reportProduct.id,
              });
              assert.equal(matchingMovements.total, 3);
              assert.equal(
                movementsExport.completed.rowCount,
                matchingMovements.total,
              );
              const movementIdsFromCsv = movementsExport.csv
                .trim()
                .split("\r\n")
                .slice(1)
                .map((line) => line.slice(1, line.indexOf(",") - 1));
              assert.deepEqual(
                movementIdsFromCsv,
                matchingMovements.data.map((movement) => movement.id),
              );
              assert.match(movementsExport.csv, /Quantity in/);
              assert.match(movementsExport.csv, /Quantity out/);
              assert.match(movementsExport.csv, /,10,0,10,/);

              const valuationExport = await createAndDownload(
                "VALUATION",
                {},
                "valuation",
              );
              const currentValuation = await reports.valuation(contextA, {
                page: 1,
                page_size: 100,
              });
              assert.equal(
                valuationExport.completed.rowCount,
                currentValuation.total,
              );
              assert.match(valuationExport.csv, /20,3,"NGN",60/);
              assert.match(valuationExport.csv, /10,2\.5,"NGN",25/);
              assert.match(valuationExport.csv, /2,1\.25,"USD",2\.5/);
              assert.deepEqual(
                currentValuation.totals.inventory_value_by_currency.map(
                  (item) => [
                    item.cost_currency,
                    item.inventory_value.toString(),
                  ],
                ),
                [
                  ["NGN", "90"],
                  ["USD", "2.5"],
                ],
              );
              const historicalValuationExport = await createAndDownload(
                "VALUATION",
                {
                  product_id: reportProduct.id,
                  warehouse_id: warehouse.id,
                  as_of: opening.occurredAt.toISOString(),
                },
                "valuation-historical",
              );
              assert.match(historicalValuationExport.csv, /10,2,"NGN",20/);

              const lowStockExport = await createAndDownload(
                "LOW_STOCK",
                { product_id: reportProduct.id, warehouse_id: warehouse.id },
                "low-stock",
              );
              assert.match(lowStockExport.csv, /18,30,15/);

              // Exercise retry through the real queue: one transient upload
              // failure must not duplicate the export or leave it terminal.
              const originalPutFile = exportStorage.putFile.bind(exportStorage);
              let failFirstUpload = true;
              exportStorage.putFile = async (...args) => {
                if (failFirstUpload) {
                  failFirstUpload = false;
                  throw new Error("integration transient upload failure");
                }
                return originalPutFile(...args);
              };
              const retryJob = await exportService.create(
                contextA,
                {
                  report_type: "INVENTORY_SUMMARY",
                  filters: { product_id: reportProduct.id },
                },
                `integration-retry-${randomUUID()}`,
              );
              let retried;
              for (let attempt = 0; attempt < 300; attempt += 1) {
                retried = await prisma.reportExport.findUniqueOrThrow({
                  where: { id: retryJob.id },
                });
                if (
                  retried.status === "COMPLETED" ||
                  retried.status === "FAILED"
                )
                  break;
                await new Promise((resolve) => setTimeout(resolve, 100));
              }
              assert.equal(retried.status, "COMPLETED", retried.lastError);
              assert.equal(retried.attemptCount, 2);

              const expiryTarget = summaryExport.completed;
              await prisma.reportExport.update({
                where: { id: expiryTarget.id },
                data: { expiresAt: new Date(Date.now() - 1_000) },
              });
              await processor.expireCompleted();
              const expired = await prisma.reportExport.findUniqueOrThrow({
                where: { id: expiryTarget.id },
              });
              assert.equal(expired.status, "EXPIRED");
              assert.equal(expired.objectKey, null);
              await assert.rejects(
                exportService.download(contextA, expiryTarget.id),
                (error) => error.getStatus() === 404,
              );

              const interruptedId = randomUUID();
              const interrupted = await prisma.reportExport.create({
                data: {
                  id: interruptedId,
                  organizationId: contextA.organizationId,
                  requestedByUserId: ownerA.userId,
                  reportType: "INVENTORY_SUMMARY",
                  idempotencyKey: `recovery-${interruptedId}`,
                  payloadHash: createHash("sha256")
                    .update(interruptedId)
                    .digest("hex"),
                  filters: { product_id: reportProduct.id },
                  warehouseScope: [warehouse.id],
                  snapshotAt: new Date(),
                },
              });
              const recoveryQueueName = `inventory-recovery-${randomUUID()}`;
              const recoveryQueue = new Queue(recoveryQueueName, {
                connection: {
                  host: process.env.REDIS_HOST ?? "127.0.0.1",
                  port: Number(process.env.REDIS_PORT ?? 6379),
                  password: process.env.REDIS_PASSWORD,
                  maxRetriesPerRequest: null,
                },
              });
              const recoveryTemp = await mkdtemp(
                join(tmpdir(), "inventory-recovery-drill-"),
              );
              const recoveryChild = spawn(
                process.execPath,
                [
                  resolve(
                    "apps/api/test/helpers/report-export-crash-worker.mjs",
                  ),
                  recoveryQueueName,
                ],
                {
                  cwd: process.cwd(),
                  env: {
                    ...process.env,
                    TMPDIR: recoveryTemp,
                    REPORT_RECOVERY_LOCK_MS: "1500",
                  },
                  stdio: ["ignore", "ignore", "ignore", "ipc"],
                },
              );
              const waitForCrashWorkerMessage = (expectedType) =>
                new Promise((resolveMessage, rejectMessage) => {
                  const timeout = setTimeout(
                    () =>
                      rejectMessage(
                        new Error(
                          `Crash worker timed out waiting for ${expectedType}`,
                        ),
                      ),
                    20_000,
                  );
                  const onMessage = (message) => {
                    if (message?.type === expectedType) {
                      clearTimeout(timeout);
                      recoveryChild.off("message", onMessage);
                      resolveMessage(message);
                    } else if (message?.type === "worker-error") {
                      clearTimeout(timeout);
                      recoveryChild.off("message", onMessage);
                      rejectMessage(
                        new Error(`Crash worker error: ${message.name}`),
                      );
                    }
                  };
                  recoveryChild.on("message", onMessage);
                  recoveryChild.once("exit", (code, signal) => {
                    clearTimeout(timeout);
                    rejectMessage(
                      new Error(
                        `Crash worker exited before ${expectedType} (${code ?? signal})`,
                      ),
                    );
                  });
                });
              const workerReady = waitForCrashWorkerMessage("worker-ready");
              let recoveryWorker;
              let recoveryS3;
              let recoveryObjectKey;
              let recoveryBackupKey;
              try {
                await workerReady;
                const uploadStarted =
                  waitForCrashWorkerMessage("upload-started");
                await recoveryQueue.add(
                  "generate",
                  { exportId: interrupted.id, retrySequence: 0 },
                  {
                    jobId: `${interrupted.id}-0`,
                    attempts: 3,
                    backoff: { type: "exponential", delay: 1_000 },
                  },
                );
                await uploadStarted;
                const processing = await prisma.reportExport.findUniqueOrThrow({
                  where: { id: interrupted.id },
                });
                assert.equal(processing.status, "PROCESSING");
                assert.equal(processing.attemptCount, 1);
                const crashRecoveryStartedAt = Date.now();
                recoveryChild.kill("SIGKILL");
                await new Promise((resolveExit) =>
                  recoveryChild.once("exit", resolveExit),
                );

                recoveryWorker = new Worker(
                  recoveryQueueName,
                  (job) => processor.process(job),
                  {
                    connection: {
                      host: process.env.REDIS_HOST ?? "127.0.0.1",
                      port: Number(process.env.REDIS_PORT ?? 6379),
                      password: process.env.REDIS_PASSWORD,
                      maxRetriesPerRequest: null,
                    },
                    concurrency: 1,
                    lockDuration: 1_500,
                    stalledInterval: 1_500,
                    maxStalledCount: 2,
                  },
                );
                await recoveryWorker.waitUntilReady();
                let recovered;
                for (let attempt = 0; attempt < 300; attempt += 1) {
                  recovered = await prisma.reportExport.findUniqueOrThrow({
                    where: { id: interrupted.id },
                  });
                  if (
                    recovered.status === "COMPLETED" ||
                    recovered.status === "FAILED"
                  )
                    break;
                  await new Promise((resolveWait) =>
                    setTimeout(resolveWait, 100),
                  );
                }
                assert.equal(
                  recovered.status,
                  "COMPLETED",
                  recovered.lastError,
                );
                assert.equal(recovered.attemptCount, 2);
                testContext.diagnostic(
                  `Worker crash recovery completed in ${Date.now() - crashRecoveryStartedAt} ms`,
                );
                recoveryObjectKey = recovered.objectKey;
                assert.ok(recoveryObjectKey);

                recoveryS3 = new S3Client({
                  region: process.env.S3_REGION ?? "us-east-1",
                  endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:9090",
                  forcePathStyle: true,
                  credentials: {
                    accessKeyId:
                      process.env.S3_ACCESS_KEY_ID ?? "inventory-local-access",
                    secretAccessKey:
                      process.env.S3_SECRET_ACCESS_KEY ??
                      "inventory-local-secret-change-before-deploy",
                  },
                });
                const listed = await recoveryS3.send(
                  new ListObjectsV2Command({
                    Bucket: process.env.S3_BUCKET ?? "inventory-local",
                    Prefix: `organizations/${contextA.organizationId}/report-exports/${interrupted.id}/`,
                  }),
                );
                assert.deepEqual(
                  (listed.Contents ?? []).map((item) => item.Key),
                  [recoveryObjectKey],
                );
                const downloaded = await exportService.download(
                  contextA,
                  interrupted.id,
                );
                const reportBytes = Buffer.from(
                  await new Response(downloaded.file.body).arrayBuffer(),
                );
                assert.match(
                  reportBytes.toString("utf8"),
                  /Report valuation item/,
                );

                const backupDirectory = await mkdtemp(
                  join(tmpdir(), "inventory-object-backup-"),
                );
                const backupPath = join(backupDirectory, "report.csv");
                recoveryBackupKey = `organizations/${contextA.organizationId}/operations-recovery-drills/${randomUUID()}/report.csv`;
                try {
                  const objectRecoveryStartedAt = Date.now();
                  const digest = createHash("sha256")
                    .update(reportBytes)
                    .digest("hex");
                  await writeFile(backupPath, reportBytes, { mode: 0o600 });
                  await exportStorage.putFile(
                    recoveryBackupKey,
                    backupPath,
                    reportBytes.length,
                  );
                  await exportStorage.delete(recoveryObjectKey);
                  await assert.rejects(
                    exportStorage.open(recoveryObjectKey),
                    MissingReportExportObjectError,
                  );
                  await assert.rejects(
                    exportService.download(contextA, interrupted.id),
                    (error) => error.getStatus() === 404,
                  );
                  const missing = await prisma.reportExport.findUniqueOrThrow({
                    where: { id: interrupted.id },
                  });
                  assert.equal(missing.status, "FAILED");
                  assert.equal(missing.objectKey, null);
                  assert.equal(
                    missing.lastError,
                    "Export artifact is missing from object storage",
                  );
                  const saved = await exportStorage.open(recoveryBackupKey);
                  const restoredBytes = Buffer.from(
                    await new Response(saved.body).arrayBuffer(),
                  );
                  await writeFile(backupPath, restoredBytes, { mode: 0o600 });
                  await exportStorage.putFile(
                    recoveryObjectKey,
                    backupPath,
                    restoredBytes.length,
                  );
                  assert.equal(
                    createHash("sha256").update(restoredBytes).digest("hex"),
                    digest,
                  );
                  const restored = await exportStorage.open(recoveryObjectKey);
                  assert.equal(
                    createHash("sha256")
                      .update(
                        Buffer.from(
                          await new Response(restored.body).arrayBuffer(),
                        ),
                      )
                      .digest("hex"),
                    digest,
                  );
                  testContext.diagnostic(
                    `Object backup, missing-object detection, and byte-verified restore completed in ${Date.now() - objectRecoveryStartedAt} ms`,
                  );
                } finally {
                  await exportStorage.delete(recoveryBackupKey);
                  await exportStorage.delete(recoveryObjectKey);
                  await rm(backupDirectory, { recursive: true, force: true });
                }
              } finally {
                recoveryChild.kill("SIGKILL");
                await recoveryWorker?.close(true);
                await recoveryQueue.obliterate({ force: true });
                await recoveryQueue.close();
                recoveryS3?.destroy();
                if (recoveryObjectKey) {
                  await exportStorage.delete(recoveryObjectKey).catch(() => {});
                }
                if (recoveryBackupKey) {
                  await exportStorage.delete(recoveryBackupKey).catch(() => {});
                }
                await rm(recoveryTemp, { recursive: true, force: true });
              }

              await exportService.onModuleDestroy();
              const pendingId = randomUUID();
              await prisma.reportExport.create({
                data: {
                  id: pendingId,
                  organizationId: contextA.organizationId,
                  requestedByUserId: ownerA.userId,
                  reportType: "INVENTORY_SUMMARY",
                  idempotencyKey: `startup-recovery-${pendingId}`,
                  payloadHash: createHash("sha256")
                    .update(pendingId)
                    .digest("hex"),
                  filters: { product_id: reportProduct.id },
                  warehouseScope: [warehouse.id],
                  snapshotAt: new Date(),
                },
              });
              exportService = new ReportExportsService(
                prisma,
                reports,
                processor,
                exportStorage,
              );
              await exportService.onModuleInit();
              const pendingRecoveryStartedAt = Date.now();
              let startupRecovered;
              for (let attempt = 0; attempt < 300; attempt += 1) {
                startupRecovered = await prisma.reportExport.findUniqueOrThrow({
                  where: { id: pendingId },
                });
                if (
                  startupRecovered.status === "COMPLETED" ||
                  startupRecovered.status === "FAILED"
                )
                  break;
                await new Promise((resolveWait) =>
                  setTimeout(resolveWait, 100),
                );
              }
              assert.equal(
                startupRecovered.status,
                "COMPLETED",
                startupRecovered.lastError,
              );
              assert.equal(startupRecovered.attemptCount, 1);
              testContext.diagnostic(
                `Startup recovery of a durable pending export completed in ${Date.now() - pendingRecoveryStartedAt} ms`,
              );
              await exportStorage.delete(startupRecovered.objectKey);
            } finally {
              await exportService.onModuleDestroy();
            }
          } finally {
            exportStorage.onModuleDestroy();
          }

          await reordering.update(
            contextA,
            ownerA.userId,
            lowStock.data[0].rule.id,
            {
              status: "PAUSED",
            },
          );

          await assert.rejects(
            reports.valuation(contextB, {
              page: 1,
              page_size: 25,
              warehouse_id: warehouse.id,
            }),
            (error) => error.getStatus() === 404,
          );
          assert.equal(
            (
              await reports.inventorySummary(contextB, {
                page: 1,
                page_size: 25,
              })
            ).data.length,
            0,
          );

          const secondWarehouse = await locations.createWarehouse(
            contextA,
            ownerA.userId,
            {
              branchId: branch.id,
              name: "Report restricted warehouse",
              code: "IT-02",
            },
          );
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `report-second-warehouse-${randomUUID()}`,
            {
              warehouseId: secondWarehouse.id,
              productId: reportProduct.id,
              documentType: "OPENING_BALANCE",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "7",
              costPerBaseUnit: "9.0000",
              costCurrency: "NGN",
            },
          );
          await prisma.membershipWarehouseGrant.create({
            data: {
              organizationId: contextA.organizationId,
              userId: ownerA.userId,
              warehouseId: warehouse.id,
            },
          });
          const limitedContext = {
            ...contextA,
            role: "WAREHOUSE_CLERK",
          };
          const limitedSummary = await reports.inventorySummary(
            limitedContext,
            { page: 1, page_size: 25, product_id: reportProduct.id },
          );
          assert.equal(limitedSummary.total, 1);
          assert.equal(limitedSummary.totals.on_hand.toString(), "20");
          assert.equal(limitedSummary.data[0].warehouse_id, warehouse.id);
          await assert.rejects(
            reports.movements(limitedContext, {
              page: 1,
              page_size: 25,
              warehouse_id: secondWarehouse.id,
            }),
            (error) => error.getStatus() === 404,
          );
          await prisma.membershipWarehouseGrant.deleteMany({
            where: {
              organizationId: contextA.organizationId,
              userId: ownerA.userId,
              warehouseId: warehouse.id,
            },
          });

          const matrixCategory = await catalog.createCategory(
            contextA,
            ownerA.userId,
            { name: `Report matrix ${randomUUID()}` },
          );
          const matrixUsdProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Report USD matrix pump",
              sku: `REPORT-USD-MATRIX-${randomUUID()}`,
              baseUnitId: unit.id,
              categoryId: matrixCategory.id,
            },
          );
          await catalog.updateProduct(
            contextA,
            ownerA.userId,
            reportProduct.id,
            {
              categoryId: matrixCategory.id,
            },
          );
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `report-matrix-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: matrixUsdProduct.id,
              documentType: "OPENING_BALANCE",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "3",
              costPerBaseUnit: "2.0000",
              costCurrency: "USD",
            },
          );
          const matrixCustomer = await customers.create(
            contextA,
            ownerA.userId,
            { name: "Report matrix USD customer" },
          );
          const matrixSalesOrder = await salesOrders.create(
            contextA,
            ownerA.userId,
            {
              customerId: matrixCustomer.id,
              warehouseId: warehouse.id,
              currency: "USD",
              lines: [
                {
                  productId: matrixUsdProduct.id,
                  quantity: "2",
                  unitPrice: "10.0000",
                },
              ],
            },
            `report-matrix-sale-${randomUUID()}`,
          );
          await salesOrders.confirm(
            contextA,
            ownerA.userId,
            matrixSalesOrder.id,
            `report-matrix-confirm-${randomUUID()}`,
          );
          const matrixSupplier = await suppliers.create(
            contextA,
            ownerA.userId,
            { name: "Report matrix USD supplier" },
          );
          const matrixPurchaseOrder = await purchaseOrders.create(
            contextA,
            ownerA.userId,
            {
              supplierId: matrixSupplier.id,
              warehouseId: warehouse.id,
              currency: "USD",
              lines: [
                {
                  productId: matrixUsdProduct.id,
                  unitId: unit.id,
                  quantity: "4",
                  unitCost: "3.0000",
                },
              ],
            },
          );
          await purchaseOrders.submit(
            contextA,
            ownerA.userId,
            matrixPurchaseOrder.id,
          );
          await purchaseOrders.receive(
            contextA,
            ownerA.userId,
            matrixPurchaseOrder.id,
            `report-matrix-receipt-${randomUUID()}`,
            {
              lines: [
                {
                  purchaseOrderLineId: matrixPurchaseOrder.lines[0].id,
                  quantity: "1",
                },
              ],
            },
          );

          const today = new Date().toISOString().slice(0, 10);
          const salesMatrixFilters = {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            category_id: matrixCategory.id,
            product_id: matrixUsdProduct.id,
            customer_id: matrixCustomer.id,
            currency: "USD",
            status: "CONFIRMED",
            q: matrixUsdProduct.name,
          };
          const filteredSales = await reports.salesProductPerformance(
            contextA,
            salesMatrixFilters,
          );
          assert.equal(filteredSales.total, 1);
          assert.equal(filteredSales.data[0].product_id, matrixUsdProduct.id);
          assert.equal(String(filteredSales.data[0].order_value), "20");
          const filteredSalesOverview = await reports.salesOverview(contextA, {
            ...salesMatrixFilters,
          });
          assert.deepEqual(
            filteredSalesOverview.order_value.map((row) => [
              row.currency,
              String(row.order_value),
            ]),
            [["USD", "20"]],
          );
          const filteredSalesTrend = await reports.salesTrends(contextA, {
            ...salesMatrixFilters,
            period: "day",
          });
          assert.deepEqual(
            filteredSalesTrend.orders.map((row) => [
              row.currency,
              String(row.order_value),
            ]),
            [["USD", "20"]],
          );
          const pageOne = await reports.salesProductPerformance(contextA, {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            page: 1,
            page_size: 1,
            sort_by: "name",
          });
          const pageTwo = await reports.salesProductPerformance(contextA, {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            page: 2,
            page_size: 1,
            sort_by: "name",
          });
          assert.equal(pageOne.total, 2);
          assert.equal(pageTwo.total, 2);
          assert.notEqual(
            pageOne.data[0].product_id,
            pageTwo.data[0].product_id,
          );
          assert.deepEqual(
            new Set([pageOne.data[0].product_id, pageTwo.data[0].product_id]),
            new Set([reportProduct.id, matrixUsdProduct.id]),
          );
          const usdOnlyPage = await reports.salesProductPerformance(contextA, {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            currency: "USD",
            page: 1,
            page_size: 1,
            sort_by: "name",
          });
          assert.equal(usdOnlyPage.total, 1);
          assert.equal(usdOnlyPage.data[0].currency, "USD");

          const customerPages = await Promise.all([
            reports.customerPerformance(contextA, {
              from: today,
              to: today,
              branch_id: branch.id,
              warehouse_id: warehouse.id,
              page: 1,
              page_size: 1,
              sort_by: "name",
            }),
            reports.customerPerformance(contextA, {
              from: today,
              to: today,
              branch_id: branch.id,
              warehouse_id: warehouse.id,
              page: 2,
              page_size: 1,
              sort_by: "name",
            }),
          ]);
          assert.equal(customerPages[0].total, 2);
          assert.equal(customerPages[1].total, 2);
          assert.notEqual(
            customerPages[0].data[0].customer_id,
            customerPages[1].data[0].customer_id,
          );
          const filteredCustomers = await reports.customerPerformance(
            contextA,
            {
              ...salesMatrixFilters,
              q: "Report matrix USD customer",
              sort_by: "name",
            },
          );
          assert.equal(filteredCustomers.total, 1);
          assert.equal(filteredCustomers.data[0].currency, "USD");

          const purchaseFilters = {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            category_id: matrixCategory.id,
            product_id: matrixUsdProduct.id,
            supplier_id: matrixSupplier.id,
            currency: "USD",
            status: "PARTIALLY_RECEIVED",
            q: matrixUsdProduct.name,
          };
          const filteredPurchase = await reports.purchaseProductPerformance(
            contextA,
            purchaseFilters,
          );
          assert.equal(filteredPurchase.total, 1);
          assert.equal(filteredPurchase.data[0].currency, "USD");
          assert.equal(String(filteredPurchase.data[0].received_quantity), "1");
          assert.equal(
            String(filteredPurchase.data[0].outstanding_quantity),
            "3",
          );
          const filteredSupplier = await reports.supplierPerformance(contextA, {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            supplier_id: matrixSupplier.id,
            currency: "USD",
            status: "PARTIALLY_RECEIVED",
            q: "Report matrix USD supplier",
            purchasing_sort_by: "name",
          });
          assert.equal(filteredSupplier.total, 1);
          assert.equal(String(filteredSupplier.data[0].ordered_value), "12");
          assert.equal(String(filteredSupplier.data[0].received_value), "3");
          const purchaseOverview = await reports.purchasingOverview(contextA, {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            supplier_id: matrixSupplier.id,
            currency: "USD",
            status: "PARTIALLY_RECEIVED",
          });
          assert.deepEqual(
            purchaseOverview.order_value.map((row) => [
              row.currency,
              String(row.order_value),
            ]),
            [["USD", "12"]],
          );
          const purchaseTrend = await reports.purchasingTrends(contextA, {
            from: today,
            to: today,
            branch_id: branch.id,
            warehouse_id: warehouse.id,
            supplier_id: matrixSupplier.id,
            currency: "USD",
            period: "day",
          });
          assert.deepEqual(
            purchaseTrend.orders.map((row) => [
              row.currency,
              String(row.order_value),
            ]),
            [["USD", "12"]],
          );

          await assert.rejects(
            reports.salesProductPerformance(contextA, {
              from: "2026-11-25",
              to: "2026-11-24",
            }),
            (error) => error.getStatus() === 400,
          );
          await assert.rejects(
            reports.salesProductPerformance(contextA, {
              product_id: foreignProduct.id,
            }),
            (error) => error.getStatus() === 404,
          );
          await assert.rejects(
            reports.salesProductPerformance(limitedContext, {
              warehouse_id: secondWarehouse.id,
            }),
            (error) => error.getStatus() === 404,
          );
          const paginationProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Report pagination item",
              sku: `REPORT-PAGE-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          for (const [label, countedQuantity] of [
            ["in", "1"],
            ["out", "0"],
          ]) {
            const adjustment = await adjustments.create(
              contextA,
              ownerA.userId,
              warehouse.id,
              {
                productId: paginationProduct.id,
                countedQuantity,
                reason: `QA pagination ${label}`,
              },
            );
            await adjustments.post(
              contextA,
              ownerA.userId,
              warehouse.id,
              adjustment.id,
            );
          }
          const movementPage = (page) =>
            reports.movements(contextA, {
              page,
              page_size: 1,
              product_id: paginationProduct.id,
              movement_type: "ADJUSTMENT",
            });
          const [movementPageOne, movementPageTwo, stableMovementPageOne] =
            await Promise.all([
              movementPage(1),
              movementPage(2),
              movementPage(1),
            ]);
          assert.equal(movementPageOne.total, 2);
          assert.equal(movementPageTwo.total, 2);
          assert.equal(movementPageOne.data.length, 1);
          assert.equal(movementPageTwo.data.length, 1);
          assert.equal(
            stableMovementPageOne.data[0].id,
            movementPageOne.data[0].id,
          );
          assert.notEqual(
            movementPageOne.data[0].id,
            movementPageTwo.data[0].id,
          );
          assert.deepEqual(
            new Set([movementPageOne.data[0].id, movementPageTwo.data[0].id])
              .size,
            2,
            "Paginated movement report must not duplicate rows",
          );
          assert.ok(
            movementPageOne.data[0].occurredAt >=
              movementPageTwo.data[0].occurredAt,
            "Movement pages must preserve descending occurrence order",
          );
          const zeroBalance = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: paginationProduct.id,
              },
            },
          });
          assert.equal(zeroBalance.onHand.toString(), "0");
        },
      );

      await t.test(
        "reorder rules are tenant-scoped, reservation-aware, idempotent, and reopen after recovery",
        async () => {
          const item = await catalog.createProduct(contextA, ownerA.userId, {
            name: "Reorder integration item",
            sku: `REORDER-${randomUUID()}`,
            baseUnitId: unit.id,
          });
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `reorder-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: item.id,
              documentType: "OPENING",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "12",
            },
          );
          await prisma.$transaction((tx) =>
            inventory.applyReservationDelta(
              tx,
              contextA,
              warehouse.id,
              item.id,
              new Prisma.Decimal("4"),
            ),
          );
          const rule = await reordering.create(contextA, ownerA.userId, {
            productId: item.id,
            warehouseId: warehouse.id,
            minimumQuantity: "10",
            targetQuantity: "30",
          });
          assert.equal(rule.alert.status, "OPEN");
          const alerts = await reordering.listAlerts(contextA, {
            page: 1,
            page_size: 10,
            productId: item.id,
          });
          assert.deepEqual(alerts.summary, { products: 1, warehouses: 1 });
          const alert = alerts.data.find(
            (entry) => entry.rule.productId === item.id,
          );
          assert.equal(alert.onHandQuantity.toString(), "12");
          assert.equal(alert.reservedQuantity.toString(), "4");
          assert.equal(alert.availableQuantity.toString(), "8");
          assert.equal(alert.suggestedQuantity.toString(), "22");
          assert.equal(alert.incomingQuantity.toString(), "0");
          assert.equal(
            (await reordering.listRules(contextB, { page: 1, page_size: 10 }))
              .total,
            0,
          );
          await assert.rejects(
            reordering.update(contextB, ownerB.userId, rule.id, {
              status: "PAUSED",
            }),
            (e) => e.getStatus() === 404,
          );
          await assert.rejects(
            reordering.create(contextA, ownerA.userId, {
              productId: item.id,
              warehouseId: warehouse.id,
              minimumQuantity: "-1",
              targetQuantity: "30",
            }),
            (e) => e.getStatus() === 409,
          );
          await assert.rejects(
            reordering.create(contextA, ownerA.userId, {
              productId: item.id,
              warehouseId: warehouse.id,
              minimumQuantity: "10",
              targetQuantity: "30",
            }),
            (e) => e.getStatus() === 409,
          );
          const concurrentEvaluations = await Promise.all([
            reordering.evaluateOrganization(contextA),
            reordering.evaluateOrganization(contextA),
          ]);
          assert.equal(
            concurrentEvaluations[0].failed + concurrentEvaluations[1].failed,
            0,
          );
          const alertRecord = await prisma.lowStockAlert.findUniqueOrThrow({
            where: {
              organizationId_reorderRuleId: {
                organizationId: contextA.organizationId,
                reorderRuleId: rule.id,
              },
            },
          });
          assert.equal(
            await prisma.lowStockAlertHistory.count({
              where: {
                organizationId: contextA.organizationId,
                alertId: alertRecord.id,
              },
            }),
            1,
          );
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `reorder-receipt-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: item.id,
              documentType: "TEST_RECEIPT",
              documentId: randomUUID(),
              movementType: "RECEIPT",
              quantityDelta: "12",
            },
          );
          await reordering.evaluateOrganization(contextA);
          assert.equal(
            (
              await prisma.lowStockAlert.findUniqueOrThrow({
                where: { id: alertRecord.id },
              })
            ).status,
            "RESOLVED",
          );
          await prisma.$transaction((tx) =>
            inventory.applyReservationDelta(
              tx,
              contextA,
              warehouse.id,
              item.id,
              new Prisma.Decimal("12"),
            ),
          );
          await reordering.evaluateOrganization(contextA);
          assert.equal(
            (
              await prisma.lowStockAlert.findUniqueOrThrow({
                where: { id: alertRecord.id },
              })
            ).status,
            "OPEN",
          );
          await reordering.update(contextA, ownerA.userId, rule.id, {
            status: "PAUSED",
          });
          assert.equal(
            (
              await reordering.listAlerts(contextA, {
                page: 1,
                page_size: 10,
                status: "RESOLVED",
              })
            ).data.some((entry) => entry.id === alertRecord.id),
            true,
          );
          assert.deepEqual(
            (await reordering.history(contextA, rule.id))
              .map((event) => event.eventType)
              .reverse(),
            ["OPENED", "RESOLVED", "REOPENED", "RESOLVED"],
          );
        },
      );
      await t.test(
        "product CRUD, uniqueness, tenant isolation, conversions and list filters",
        async () => {
          assert.equal(
            (
              await catalog.getProduct(contextA, product.id)
            ).defaultCost.toString(),
            "1.25",
          );
          await assert.rejects(
            catalog.getProduct(contextA, foreignProduct.id),
            (e) => e.getStatus() === 404,
          );
          await assert.rejects(
            catalog.createProduct(contextA, ownerA.userId, {
              name: "Duplicate",
              sku: product.sku,
              baseUnitId: unit.id,
            }),
            (e) => e.getStatus() === 409,
          );
          await assert.rejects(
            catalog.createProduct(contextA, ownerA.userId, {
              name: "Duplicate barcode",
              sku: `SKU-${randomUUID()}`,
              barcode: product.barcode,
              baseUnitId: unit.id,
            }),
            (e) => e.getStatus() === 409,
          );
          await catalog.updateProduct(contextA, ownerA.userId, product.id, {
            name: "Edited item",
          });
          assert.equal(
            (
              await catalog.listProducts(contextA, {
                page: 1,
                page_size: 10,
                q: "Edited",
              })
            ).total,
            1,
          );
          assert.equal(
            (
              await catalog.listProducts(contextA, {
                page: 1,
                page_size: 1,
                q: product.sku,
              })
            ).total,
            1,
          );
          assert.equal(
            (
              await catalog.listProducts(contextA, {
                page: 1,
                page_size: 1,
                q: product.barcode,
              })
            ).total,
            1,
          );
          await catalog.addProductConversion(
            contextA,
            ownerA.userId,
            product.id,
            { unitId: pack.id, baseQuantity: "6" },
          );
          assert.equal(
            (await catalog.listProductConversions(contextA, product.id)).length,
            1,
          );
          await assert.rejects(
            catalog.addProductConversion(contextA, ownerA.userId, product.id, {
              unitId: pack.id,
              baseQuantity: "12",
            }),
            (e) => e.getStatus() === 409,
          );
          await assert.rejects(
            catalog.addProductConversion(contextA, ownerA.userId, product.id, {
              unitId: foreignUnit.id,
              baseQuantity: "6",
            }),
            (e) => e.getStatus() === 404,
          );
          assert.equal(
            (
              await catalog.getProduct(contextA, product.id)
            ).defaultSalePrice.toString(),
            "3.5",
          );
          const archived = await catalog.archiveProduct(
            contextA,
            ownerA.userId,
            product.id,
          );
          assert.equal(archived.status, "ARCHIVED");
        },
      );

      await t.test(
        "CSV product preview and commit are tenant-scoped and idempotent; opening balances post once",
        async () => {
          const sku = `CSV-${randomUUID()}`;
          const csv = Buffer.from(
            `SKU,Product Name,Base Unit,Cost,Cost Currency\n${sku},CSV Import Product,PCS,42.5000,NGN\n`,
          );
          const preview = await imports.preview(
            contextA,
            ownerA.userId,
            "PRODUCTS",
            {
              originalname: "products.csv",
              mimetype: "text/csv",
              buffer: csv,
              size: csv.length,
            },
          );
          assert.equal(preview.summary.validRows, 1);
          assert.equal(
            await prisma.product.count({
              where: {
                organizationId: contextA.organizationId,
                skuNormalized: sku.toLocaleUpperCase("en-US"),
              },
            }),
            0,
          );
          await assert.rejects(
            imports.get(contextB, preview.id),
            (error) => error.getStatus() === 404,
          );
          const committed = await imports.commit(
            contextA,
            ownerA.userId,
            preview.id,
            `csv-product-${preview.id}`,
            "PRODUCTS",
          );
          assert.equal(committed.status, "COMMITTED");
          assert.equal(
            (await imports.auditHistory(contextA, preview.id))[0]?.action,
            "COMMITTED",
          );
          assert.equal(
            await prisma.product.count({
              where: {
                organizationId: contextA.organizationId,
                skuNormalized: sku.toLocaleUpperCase("en-US"),
              },
            }),
            1,
          );
          await imports.commit(
            contextA,
            ownerA.userId,
            preview.id,
            `csv-product-${preview.id}`,
            "PRODUCTS",
          );
          assert.equal(
            await prisma.product.count({
              where: {
                organizationId: contextA.organizationId,
                skuNormalized: sku.toLocaleUpperCase("en-US"),
              },
            }),
            1,
          );

          const imported = await prisma.product.findFirstOrThrow({
            where: {
              organizationId: contextA.organizationId,
              skuNormalized: sku.toLocaleUpperCase("en-US"),
            },
          });
          const openingCsv = Buffer.from(
            `SKU,Warehouse Code,Opening Quantity,Opening Unit Cost,Cost Currency,Source Reference\n${sku},IT-01,12,42.5000,NGN,initial count\n`,
          );
          const openingPreview = await imports.preview(
            contextA,
            ownerA.userId,
            "OPENING_BALANCES",
            {
              originalname: "opening.csv",
              mimetype: "text/csv",
              buffer: openingCsv,
              size: openingCsv.length,
            },
          );
          assert.equal(openingPreview.summary.validRows, 1);
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                productId: imported.id,
              },
            }),
            0,
          );
          const openingCommitted = await imports.commit(
            contextA,
            ownerA.userId,
            openingPreview.id,
            `csv-opening-${openingPreview.id}`,
            "OPENING_BALANCES",
          );
          assert.equal(openingCommitted.status, "COMMITTED");
          const movement = await prisma.stockMovement.findFirstOrThrow({
            where: {
              organizationId: contextA.organizationId,
              productId: imported.id,
            },
          });
          assert.equal(movement.movementType, "OPENING_BALANCE");
          assert.equal(movement.quantityDelta.toString(), "12");
          await imports.commit(
            contextA,
            ownerA.userId,
            openingPreview.id,
            `csv-opening-${openingPreview.id}`,
            "OPENING_BALANCES",
          );
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                productId: imported.id,
              },
            }),
            1,
          );

          const shouldNotImportSku = `CSV-NOT-PARTIAL-${randomUUID()}`;
          const duplicateCsv = Buffer.from(
            `SKU,Product Name,Base Unit\n${sku},Duplicate CSV Product,PCS\n${shouldNotImportSku},Valid row must stay atomic,PCS\n`,
          );
          const invalid = await imports.preview(
            contextA,
            ownerA.userId,
            "PRODUCTS",
            {
              originalname: "duplicate.csv",
              mimetype: "text/csv",
              buffer: duplicateCsv,
              size: duplicateCsv.length,
            },
          );
          assert.equal(invalid.summary.validRows, 1);
          assert.equal(invalid.summary.invalidRows, 1);
          await assert.rejects(
            imports.commit(
              contextA,
              ownerA.userId,
              invalid.id,
              `csv-invalid-${invalid.id}`,
              "PRODUCTS",
            ),
            (error) => error.getStatus() === 409,
          );
          assert.equal(
            await prisma.product.count({
              where: {
                organizationId: contextA.organizationId,
                skuNormalized: sku.toLocaleUpperCase("en-US"),
              },
            }),
            1,
          );
          assert.equal(
            await prisma.product.count({
              where: {
                organizationId: contextA.organizationId,
                skuNormalized: shouldNotImportSku.toLocaleUpperCase("en-US"),
              },
            }),
            0,
          );

          await admin.query(
            `CREATE FUNCTION "${schema}".fail_import_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type IN ('imports.batch.committed', 'inventory.movement.posted') THEN RAISE EXCEPTION 'injected import outbox failure'; END IF; RETURN NEW; END; $$`,
          );
          await admin.query(
            `CREATE TRIGGER fail_import_outbox BEFORE INSERT ON "${schema}".outbox_events FOR EACH ROW EXECUTE FUNCTION "${schema}".fail_import_outbox()`,
          );
          try {
            const rollbackSku = `CSV-ROLLBACK-${randomUUID()}`;
            const rollbackCsv = Buffer.from(
              `SKU,Product Name,Base Unit\n${rollbackSku},Rollback Product,PCS\n`,
            );
            const rollbackPreview = await imports.preview(
              contextA,
              ownerA.userId,
              "PRODUCTS",
              {
                originalname: "rollback.csv",
                mimetype: "text/csv",
                buffer: rollbackCsv,
                size: rollbackCsv.length,
              },
            );
            const rollbackKey = `csv-rollback-${rollbackPreview.id}`;
            await assert.rejects(
              imports.commit(
                contextA,
                ownerA.userId,
                rollbackPreview.id,
                rollbackKey,
                "PRODUCTS",
              ),
              /injected import outbox failure/,
            );
            assert.equal(
              await prisma.product.count({
                where: {
                  organizationId: contextA.organizationId,
                  skuNormalized: rollbackSku.toLocaleUpperCase("en-US"),
                },
              }),
              0,
            );
            assert.equal(
              (
                await prisma.importBatch.findUniqueOrThrow({
                  where: { id: rollbackPreview.id },
                })
              ).status,
              "PREVIEWED",
            );
            assert.equal(
              await prisma.idempotencyRecord.count({
                where: {
                  organizationId: contextA.organizationId,
                  key: rollbackKey,
                },
              }),
              0,
            );

            const openingProduct = await catalog.createProduct(
              contextA,
              ownerA.userId,
              {
                name: "Rollback opening item",
                sku: `OPEN-ROLLBACK-${randomUUID()}`,
                baseUnitId: unit.id,
              },
            );
            const openingRollbackCsv = Buffer.from(
              `SKU,Warehouse Code,Opening Quantity,Opening Unit Cost,Cost Currency\n${openingProduct.sku},IT-01,7,10.00,NGN\n`,
            );
            const openingRollbackPreview = await imports.preview(
              contextA,
              ownerA.userId,
              "OPENING_BALANCES",
              {
                originalname: "opening-rollback.csv",
                mimetype: "text/csv",
                buffer: openingRollbackCsv,
                size: openingRollbackCsv.length,
              },
            );
            assert.equal(openingRollbackPreview.summary.validRows, 1);
            await assert.rejects(
              imports.commit(
                contextA,
                ownerA.userId,
                openingRollbackPreview.id,
                `opening-rollback-${openingRollbackPreview.id}`,
                "OPENING_BALANCES",
              ),
              /injected import outbox failure/,
            );
            assert.equal(
              await prisma.stockMovement.count({
                where: {
                  organizationId: contextA.organizationId,
                  productId: openingProduct.id,
                },
              }),
              0,
            );
            assert.equal(
              await prisma.inventoryBalance.count({
                where: {
                  organizationId: contextA.organizationId,
                  productId: openingProduct.id,
                },
              }),
              0,
            );
            assert.equal(
              (
                await prisma.importBatch.findUniqueOrThrow({
                  where: { id: openingRollbackPreview.id },
                })
              ).status,
              "PREVIEWED",
            );
          } finally {
            await admin.query(
              `DROP TRIGGER fail_import_outbox ON "${schema}".outbox_events`,
            );
            await admin.query(`DROP FUNCTION "${schema}".fail_import_outbox()`);
          }
        },
      );

      await t.test(
        "supplier CRUD, search, tenant isolation, uniqueness and audit history",
        async () => {
          const supplier = await suppliers.create(contextA, ownerA.userId, {
            name: "  North Supply  ",
            contactName: "Ada Buyer",
            email: "ORDERS@NORTH.EXAMPLE",
            phone: "+234 801 234 5678",
            addressLine1: "12 Market Road",
            city: "Lagos",
            region: "Lagos",
            countryCode: "ng",
          });
          assert.equal(supplier.name, "North Supply");
          assert.equal(supplier.email, "orders@north.example");
          assert.equal(supplier.countryCode, "NG");
          await assert.rejects(
            suppliers.create(contextA, ownerA.userId, {
              name: "north   supply",
            }),
            (e) => e.getStatus() === 409,
          );
          await assert.rejects(
            suppliers.get(contextB, supplier.id),
            (e) => e.getStatus() === 404,
          );
          const search = await suppliers.list(contextA, {
            page: 1,
            page_size: 10,
            q: "Ada Buyer",
          });
          assert.equal(search.total, 1);
          const edited = await suppliers.update(
            contextA,
            ownerA.userId,
            supplier.id,
            {
              phone: "+234 809 111 2222",
              termsNotes: "Delivery contact to confirm each order",
            },
          );
          assert.equal(edited.phone, "+234 809 111 2222");
          assert.equal(
            await prisma.auditEvent.count({
              where: {
                organizationId: contextA.organizationId,
                entityType: "SUPPLIER",
                entityId: supplier.id,
              },
            }),
            2,
          );
          assert.equal(
            (await suppliers.archive(contextA, ownerA.userId, supplier.id))
              .status,
            "ARCHIVED",
          );
          const history = await suppliers.auditHistory(contextA, supplier.id);
          assert.deepEqual(history.map((event) => event.action).sort(), [
            "ARCHIVED",
            "CREATED",
            "UPDATED",
          ]);
          await assert.rejects(
            suppliers.update(contextA, ownerA.userId, supplier.id, {
              name: "Changed",
            }),
            (e) => e.getStatus() === 409,
          );
          await assert.rejects(
            purchaseOrders.create(contextA, ownerA.userId, {
              supplierId: supplier.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                {
                  productId: product.id,
                  unitId: unit.id,
                  quantity: "1",
                  unitCost: "1",
                },
              ],
            }),
            (error) => error.getStatus() === 404,
            "a purchase order cannot reference an archived supplier",
          );
        },
      );

      await t.test(
        "customer CRUD, normalized email uniqueness, search, archive and tenant scope",
        async () => {
          const customer = await customers.create(contextA, ownerA.userId, {
            name: "Ada Customer",
            type: "BUSINESS",
            contactName: "Ada Buyer",
            email: "ADA@example.test",
            phone: "+234 809 111 2222",
            billingCity: "Lagos",
            billingCountryCode: "ng",
            shippingAddressLine1: "12 Market Road",
            notes: "Call before delivery",
          });
          assert.equal(customer.email, "ada@example.test");
          assert.equal(customer.shippingAddressLine1, "12 Market Road");
          await assert.rejects(
            customers.get(contextB, customer.id),
            (error) => error.getStatus() === 404,
          );
          await assert.rejects(
            customers.create(contextA, ownerA.userId, {
              name: "Duplicate customer",
              email: "ada@example.test",
            }),
            (error) => error.getStatus() === 409,
          );
          assert.equal(
            (
              await customers.list(contextA, {
                page: 1,
                page_size: 10,
                q: "Ada Buyer",
                status: "ACTIVE",
              })
            ).total,
            1,
          );
          const updated = await customers.update(
            contextA,
            ownerA.userId,
            customer.id,
            { phone: "+234 809 222 3333", billingCity: "Abuja" },
          );
          assert.equal(updated.billingCity, "Abuja");
          assert.equal(
            (await customers.archive(contextA, ownerA.userId, customer.id))
              .status,
            "ARCHIVED",
          );
          await assert.rejects(
            customers.update(contextA, ownerA.userId, customer.id, {
              name: "Edited after archive",
            }),
            (error) => error.getStatus() === 409,
          );
          await assert.rejects(
            salesOrders.create(
              contextA,
              ownerA.userId,
              {
                customerId: customer.id,
                warehouseId: warehouse.id,
                currency: "NGN",
                lines: [
                  {
                    productId: product.id,
                    unitId: unit.id,
                    quantity: "1",
                    unitPrice: "1",
                  },
                ],
              },
              `archived-customer-${randomUUID()}`,
            ),
            (error) => error.getStatus() === 404,
            "a sales order cannot reference an archived customer",
          );
          assert.deepEqual(
            (await customers.auditHistory(contextA, customer.id))
              .map((event) => event.action)
              .sort(),
            ["ARCHIVED", "CREATED", "UPDATED"],
          );
        },
      );

      const stockProduct = await catalog.createProduct(
        contextA,
        ownerA.userId,
        {
          name: "Stock item",
          sku: `STOCK-${randomUUID()}`,
          baseUnitId: unit.id,
        },
      );
      await t.test(
        "sales order drafts, atomic reservations, cancellation release, idempotency, races and tenant scope",
        async () => {
          const salesProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Sales reservation item",
              sku: `SALE-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          const customer = await customers.create(contextA, ownerA.userId, {
            name: `Sales customer ${randomUUID()}`,
          });
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `sales-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: salesProduct.id,
              documentType: "OPENING_BALANCE",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "7",
              costPerBaseUnit: "1.2500",
              costCurrency: "NGN",
            },
          );
          const makeOrder = (quantity) =>
            salesOrders.create(
              contextA,
              ownerA.userId,
              {
                customerId: customer.id,
                warehouseId: warehouse.id,
                currency: "NGN",
                lines: [
                  { productId: salesProduct.id, quantity, unitPrice: "2.5000" },
                ],
              },
              `sales-create-${randomUUID()}`,
            );

          const first = await makeOrder("5");
          assert.equal(first.status, "DRAFT");
          assert.match(first.number, /^SO-\d{6}$/);
          assert.equal(first.total.toString(), "12.5");
          await assert.rejects(
            salesOrders.get(contextB, first.id),
            (error) => error.getStatus() === 404,
          );
          await salesOrders.confirm(
            contextA,
            ownerA.userId,
            first.id,
            "sales-confirm-first",
          );
          const reserved = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: salesProduct.id,
              },
            },
          });
          assert.equal(reserved.onHand.toString(), "7");
          assert.equal(reserved.reserved.toString(), "5");
          assert.equal(
            reserved.onHand.minus(reserved.reserved).toString(),
            "2",
          );
          const replayedConfirm = await salesOrders.confirm(
            contextA,
            ownerA.userId,
            first.id,
            "sales-confirm-first",
          );
          assert.equal(replayedConfirm.status, "CONFIRMED");
          await assert.rejects(
            salesOrders.confirm(
              contextA,
              ownerA.userId,
              first.id,
              "sales-confirm-first-different",
            ),
            (error) => error.getStatus() === 409,
          );
          const conflicting = await makeOrder("3");
          await assert.rejects(
            salesOrders.confirm(
              contextA,
              ownerA.userId,
              conflicting.id,
              "sales-confirm-conflicting",
            ),
            (error) => error.getStatus() === 409,
          );
          assert.equal(
            (await salesOrders.get(contextA, conflicting.id)).status,
            "DRAFT",
          );
          await salesOrders.cancel(
            contextA,
            ownerA.userId,
            first.id,
            "sales-cancel-first",
          );
          await salesOrders.cancel(
            contextA,
            ownerA.userId,
            first.id,
            "sales-cancel-first",
          );
          const released = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: salesProduct.id,
              },
            },
          });
          assert.equal(released.reserved.toString(), "0");
          assert.equal(
            (
              await salesOrders.reconcileReservations(
                contextA,
                warehouse.id,
                salesProduct.id,
              )
            ).reconciled,
            true,
          );
          const competing = await Promise.all([makeOrder("4"), makeOrder("4")]);
          const results = await Promise.allSettled(
            competing.map((order) =>
              salesOrders.confirm(
                contextA,
                ownerA.userId,
                order.id,
                `sales-race-${order.id}`,
              ),
            ),
          );
          assert.equal(
            results.filter((result) => result.status === "fulfilled").length,
            1,
          );
          const finalBalance = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: salesProduct.id,
              },
            },
          });
          assert.equal(finalBalance.onHand.toString(), "7");
          assert.equal(finalBalance.reserved.toString(), "4");
          assert.equal(
            (
              await salesOrders.reconcileReservations(
                contextA,
                warehouse.id,
                salesProduct.id,
              )
            ).reconciled,
            true,
          );
          const winnerIndex = results.findIndex(
            (result) => result.status === "fulfilled",
          );
          const winner = competing[winnerIndex];
          const salesLineId = winner.lines[0].id;
          const cancellationRaceOrder = await makeOrder("1");
          await salesOrders.confirm(
            contextA,
            ownerA.userId,
            cancellationRaceOrder.id,
            `sales-confirm-${cancellationRaceOrder.id}`,
          );
          const pickCancelRace = await Promise.allSettled([
            salesOrders.pick(
              contextA,
              ownerA.userId,
              cancellationRaceOrder.id,
              "sales-pick-cancel-race",
              {
                lines: [
                  {
                    salesOrderLineId: cancellationRaceOrder.lines[0].id,
                    quantity: "1",
                  },
                ],
              },
            ),
            salesOrders.cancel(
              contextA,
              ownerA.userId,
              cancellationRaceOrder.id,
              "sales-cancel-pick-race",
            ),
          ]);
          assert.equal(
            pickCancelRace.filter((result) => result.status === "fulfilled")
              .length,
            1,
          );
          const pickedCancellationRace =
            pickCancelRace[0].status === "fulfilled";
          if (pickedCancellationRace) {
            await salesOrders.fulfill(
              contextA,
              ownerA.userId,
              cancellationRaceOrder.id,
              "sales-fulfill-cancel-race",
              {
                lines: [
                  {
                    salesOrderLineId: cancellationRaceOrder.lines[0].id,
                    quantity: "1",
                  },
                ],
              },
            );
          }
          const pickerUserId = randomUUID();
          const pickerEmail = `sales-picker-${pickerUserId}@example.test`;
          await prisma.user.create({
            data: {
              id: pickerUserId,
              email: pickerEmail,
              emailNormalized: pickerEmail,
              passwordHash: "integration-only",
              status: "ACTIVE",
              emailVerifiedAt: new Date(),
            },
          });
          const pickerMembership = await prisma.membership.create({
            data: {
              organizationId: contextA.organizationId,
              userId: pickerUserId,
              role: "WAREHOUSE_CLERK",
            },
          });
          const ungrantedPicker = {
            organizationId: contextA.organizationId,
            membershipId: pickerMembership.id,
            userId: pickerUserId,
            role: "WAREHOUSE_CLERK",
          };
          await assert.rejects(
            salesOrders.pick(
              ungrantedPicker,
              pickerUserId,
              winner.id,
              "sales-pick-ungranted",
              {
                lines: [{ salesOrderLineId: salesLineId, quantity: "1" }],
              },
            ),
            (error) => error.getStatus() === 404,
          );
          await assert.rejects(
            salesOrders.pick(
              contextA,
              ownerA.userId,
              winner.id,
              "pick-too-many",
              {
                lines: [{ salesOrderLineId: salesLineId, quantity: "5" }],
              },
            ),
            (error) => error.getStatus() === 409,
          );
          const pickCommands = [
            { key: "sales-pick-race-a", quantity: "3" },
            { key: "sales-pick-race-b", quantity: "2" },
          ];
          const pickRaces = await Promise.allSettled(
            pickCommands.map(({ key, quantity }) =>
              salesOrders.pick(contextA, ownerA.userId, winner.id, key, {
                lines: [{ salesOrderLineId: salesLineId, quantity }],
              }),
            ),
          );
          assert.equal(
            pickRaces.filter((result) => result.status === "fulfilled").length,
            1,
          );
          const pickedIndex = pickRaces.findIndex(
            (result) => result.status === "fulfilled",
          );
          const acceptedPick = await salesOrders.pick(
            contextA,
            ownerA.userId,
            winner.id,
            pickCommands[pickedIndex].key,
            {
              lines: [
                {
                  salesOrderLineId: salesLineId,
                  quantity: pickCommands[pickedIndex].quantity,
                },
              ],
            },
          );
          const replayedPick = await salesOrders.pick(
            contextA,
            ownerA.userId,
            winner.id,
            pickCommands[pickedIndex].key,
            {
              lines: [
                {
                  salesOrderLineId: salesLineId,
                  quantity: pickCommands[pickedIndex].quantity,
                },
              ],
            },
          );
          assert.equal(acceptedPick.id, replayedPick.id);
          await assert.rejects(
            salesOrders.picks(contextB, winner.id),
            (error) => error.getStatus() === 404,
          );
          const initiallyPicked = Number(pickCommands[pickedIndex].quantity);
          const remainingToPick = String(4 - initiallyPicked);
          const pickRollbackOrder = await makeOrder("2");
          await salesOrders.confirm(
            contextA,
            ownerA.userId,
            pickRollbackOrder.id,
            `sales-confirm-${pickRollbackOrder.id}`,
          );
          const rollbackPickKey = `pick-outbox-${randomUUID()}`;
          const originalTransaction = prisma.$transaction.bind(prisma);
          prisma.$transaction = (callback, ...args) =>
            originalTransaction(
              (tx) =>
                callback(
                  new Proxy(tx, {
                    get(target, property, receiver) {
                      const value = Reflect.get(target, property, receiver);
                      if (property === "outboxEvent")
                        return new Proxy(value, {
                          get(delegate, method, modelReceiver) {
                            if (method === "create")
                              return async () => {
                                throw new Error("injected pick outbox failure");
                              };
                            const result = Reflect.get(
                              delegate,
                              method,
                              modelReceiver,
                            );
                            return typeof result === "function"
                              ? result.bind(delegate)
                              : result;
                          },
                        });
                      return typeof value === "function"
                        ? value.bind(target)
                        : value;
                    },
                  }),
                ),
              ...args,
            );
          try {
            await assert.rejects(
              salesOrders.pick(
                contextA,
                ownerA.userId,
                pickRollbackOrder.id,
                rollbackPickKey,
                {
                  lines: [
                    {
                      salesOrderLineId: pickRollbackOrder.lines[0].id,
                      quantity: "1",
                    },
                  ],
                },
              ),
              /injected pick outbox failure/,
            );
          } finally {
            prisma.$transaction = originalTransaction;
          }
          assert.equal(
            (
              await salesOrders.get(contextA, pickRollbackOrder.id)
            ).lines[0].pickedQuantity.toString(),
            "0",
          );
          assert.equal(
            await prisma.salesPick.count({
              where: {
                organizationId: contextA.organizationId,
                salesOrderId: pickRollbackOrder.id,
              },
            }),
            0,
          );
          assert.equal(
            await prisma.idempotencyRecord.findUnique({
              where: {
                organizationId_key: {
                  organizationId: contextA.organizationId,
                  key: rollbackPickKey,
                },
              },
            }),
            null,
          );
          await salesOrders.cancel(
            contextA,
            ownerA.userId,
            pickRollbackOrder.id,
            `sales-cancel-${pickRollbackOrder.id}`,
          );
          await assert.rejects(
            salesOrders.cancel(
              contextA,
              ownerA.userId,
              winner.id,
              "sales-cancel-picked",
            ),
            (error) => error.getStatus() === 409,
          );
          await salesOrders.pick(
            contextA,
            ownerA.userId,
            winner.id,
            "sales-pick-top-up",
            {
              lines: [
                { salesOrderLineId: salesLineId, quantity: remainingToPick },
              ],
            },
          );
          const pickedOrder = await salesOrders.get(contextA, winner.id);
          assert.equal(pickedOrder.lines[0].pickedQuantity.toString(), "4");
          const partialInput = {
            lines: [{ salesOrderLineId: salesLineId, quantity: "2" }],
          };
          const beforeFulfillmentFailure =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: warehouse.id,
                  productId: salesProduct.id,
                },
              },
            });
          const movementsBeforeFulfillmentFailure =
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                productId: salesProduct.id,
              },
            });
          const fulfillmentRollbackKey = `fulfill-outbox-${randomUUID()}`;
          const originalFulfillmentTransaction =
            prisma.$transaction.bind(prisma);
          prisma.$transaction = (callback, ...args) =>
            originalFulfillmentTransaction(
              (tx) =>
                callback(
                  new Proxy(tx, {
                    get(target, property, receiver) {
                      const value = Reflect.get(target, property, receiver);
                      if (property === "outboxEvent")
                        return new Proxy(value, {
                          get(delegate, method, modelReceiver) {
                            if (method === "create")
                              return async () => {
                                throw new Error(
                                  "injected fulfillment outbox failure",
                                );
                              };
                            const result = Reflect.get(
                              delegate,
                              method,
                              modelReceiver,
                            );
                            return typeof result === "function"
                              ? result.bind(delegate)
                              : result;
                          },
                        });
                      return typeof value === "function"
                        ? value.bind(target)
                        : value;
                    },
                  }),
                ),
              ...args,
            );
          try {
            await assert.rejects(
              salesOrders.fulfill(
                contextA,
                ownerA.userId,
                winner.id,
                fulfillmentRollbackKey,
                { lines: [{ salesOrderLineId: salesLineId, quantity: "1" }] },
              ),
              /injected fulfillment outbox failure/,
            );
          } finally {
            prisma.$transaction = originalFulfillmentTransaction;
          }
          const afterFulfillmentFailure =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: warehouse.id,
                  productId: salesProduct.id,
                },
              },
            });
          assert.equal(
            afterFulfillmentFailure.onHand.toString(),
            beforeFulfillmentFailure.onHand.toString(),
          );
          assert.equal(
            afterFulfillmentFailure.reserved.toString(),
            beforeFulfillmentFailure.reserved.toString(),
          );
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                productId: salesProduct.id,
              },
            }),
            movementsBeforeFulfillmentFailure,
          );
          assert.equal(
            await prisma.salesFulfillment.count({
              where: {
                organizationId: contextA.organizationId,
                salesOrderId: winner.id,
              },
            }),
            0,
          );
          assert.equal(
            await prisma.idempotencyRecord.findUnique({
              where: {
                organizationId_key: {
                  organizationId: contextA.organizationId,
                  key: fulfillmentRollbackKey,
                },
              },
            }),
            null,
          );
          await assert.rejects(
            salesOrders.fulfill(
              contextA,
              ownerA.userId,
              pickRollbackOrder.id,
              "fulfill-not-picked",
              {
                lines: [
                  {
                    salesOrderLineId: pickRollbackOrder.lines[0].id,
                    quantity: "1",
                  },
                ],
              },
            ),
            (error) => error.getStatus() === 409,
          );
          const partialFulfillment = await salesOrders.fulfill(
            contextA,
            ownerA.userId,
            winner.id,
            "sales-fulfill-partial",
            partialInput,
          );
          const replayedFulfillment = await salesOrders.fulfill(
            contextA,
            ownerA.userId,
            winner.id,
            "sales-fulfill-partial",
            partialInput,
          );
          assert.equal(partialFulfillment.id, replayedFulfillment.id);
          assert.equal(
            (await salesOrders.get(contextA, winner.id)).status,
            "PARTIALLY_FULFILLED",
          );
          await assert.rejects(
            salesOrders.fulfill(
              contextA,
              ownerA.userId,
              winner.id,
              "sales-fulfill-over",
              {
                lines: [{ salesOrderLineId: salesLineId, quantity: "3" }],
              },
            ),
            (error) => error.getStatus() === 409,
          );
          const fulfillmentRaces = await Promise.allSettled(
            ["sales-fulfill-race-a", "sales-fulfill-race-b"].map((key) =>
              salesOrders.fulfill(contextA, ownerA.userId, winner.id, key, {
                lines: [{ salesOrderLineId: salesLineId, quantity: "2" }],
              }),
            ),
          );
          assert.equal(
            fulfillmentRaces.filter((result) => result.status === "fulfilled")
              .length,
            1,
          );
          const fulfilledOrder = await salesOrders.get(contextA, winner.id);
          assert.equal(fulfilledOrder.status, "FULFILLED");
          assert.equal(
            fulfilledOrder.lines[0].fulfilledQuantity.toString(),
            "4",
          );
          assert.equal(fulfilledOrder.lines[0].pickedQuantity.toString(), "4");
          assert.equal(fulfilledOrder.lines[0].reservation.status, "CONSUMED");
          const fulfilledBalance =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: warehouse.id,
                  productId: salesProduct.id,
                },
              },
            });
          assert.equal(
            fulfilledBalance.onHand.toString(),
            pickedCancellationRace ? "2" : "3",
          );
          assert.equal(fulfilledBalance.reserved.toString(), "0");
          assert.equal(
            (
              await salesOrders.reconcileReservations(
                contextA,
                warehouse.id,
                salesProduct.id,
              )
            ).reconciled,
            true,
          );
          assert.equal(
            (await salesOrders.fulfillments(contextA, winner.id)).length,
            2,
          );
          await assert.rejects(
            salesOrders.create(
              contextA,
              ownerA.userId,
              {
                customerId: (
                  await customers.create(contextB, ownerB.userId, {
                    name: `Foreign ${randomUUID()}`,
                  })
                ).id,
                warehouseId: warehouse.id,
                currency: "NGN",
                lines: [
                  { productId: salesProduct.id, quantity: "1", unitPrice: "1" },
                ],
              },
              `sales-foreign-${randomUUID()}`,
            ),
            (error) => error.getStatus() === 404,
          );
          await assert.rejects(
            salesOrders.create(
              { ...contextA, role: "SALES", userId: ownerB.userId },
              ownerB.userId,
              {
                customerId: customer.id,
                warehouseId: warehouse.id,
                currency: "NGN",
                lines: [
                  { productId: salesProduct.id, quantity: "1", unitPrice: "1" },
                ],
              },
              `sales-scope-${randomUUID()}`,
            ),
            (error) => error.getStatus() === 404,
          );
        },
      );
      await t.test(
        "purchase order lifecycle, partial and full receiving, idempotency and stock posting",
        async () => {
          const receivingProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Receiving integration item",
              sku: `RECEIVE-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          const supplier = await suppliers.create(contextA, ownerA.userId, {
            name: `Receiving supplier ${randomUUID()}`,
          });
          let order = await purchaseOrders.create(contextA, ownerA.userId, {
            supplierId: supplier.id,
            warehouseId: warehouse.id,
            currency: "NGN",
            lines: [
              {
                productId: receivingProduct.id,
                unitId: unit.id,
                quantity: "10",
                unitCost: "2.5000",
              },
            ],
          });
          assert.equal(order.status, "DRAFT");
          assert.match(order.number, /^PO-\d{6}$/);
          assert.equal(order.subtotal.toString(), "25");
          await assert.rejects(
            purchaseOrders.get(contextB, ownerB.userId, order.id),
            (error) => error.getStatus() === 404,
          );
          await purchaseOrders.update(contextA, ownerA.userId, order.id, {
            supplierId: supplier.id,
            warehouseId: warehouse.id,
            currency: "NGN",
            lines: [
              {
                productId: receivingProduct.id,
                unitId: unit.id,
                quantity: "10",
                unitCost: "2.7500",
              },
            ],
          });
          order = await purchaseOrders.get(contextA, ownerA.userId, order.id);
          assert.equal(order.subtotal.toString(), "27.5");
          await purchaseOrders.submit(contextA, ownerA.userId, order.id);
          await assert.rejects(
            purchaseOrders.update(contextA, ownerA.userId, order.id, {
              supplierId: supplier.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                {
                  productId: receivingProduct.id,
                  unitId: unit.id,
                  quantity: "11",
                  unitCost: "2.5000",
                },
              ],
            }),
            (error) => error.getStatus() === 409,
          );
          const receiptInput = {
            lines: [{ purchaseOrderLineId: order.lines[0].id, quantity: "4" }],
          };
          const firstReceipt = await purchaseOrders.receive(
            contextA,
            ownerA.userId,
            order.id,
            "receive-part-one",
            receiptInput,
          );
          const replay = await purchaseOrders.receive(
            contextA,
            ownerA.userId,
            order.id,
            "receive-part-one",
            receiptInput,
          );
          assert.equal(firstReceipt.id, replay.id);
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                documentId: firstReceipt.id,
              },
            }),
            1,
          );
          await assert.rejects(
            purchaseOrders.receive(
              contextA,
              ownerA.userId,
              order.id,
              "receive-too-much",
              {
                lines: [
                  { purchaseOrderLineId: order.lines[0].id, quantity: "7" },
                ],
              },
            ),
            (error) => error.getStatus() === 409,
          );
          const midBalance = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: receivingProduct.id,
              },
            },
          });
          assert.equal(midBalance.onHand.toString(), "4");
          assert.equal(midBalance.averageCost.toString(), "2.75");
          const secondReceipt = await purchaseOrders.receive(
            contextA,
            ownerA.userId,
            order.id,
            "receive-part-two",
            {
              lines: [
                { purchaseOrderLineId: order.lines[0].id, quantity: "6" },
              ],
            },
          );
          assert.equal(secondReceipt.lines.length, 1);
          assert.equal(
            (await purchaseOrders.get(contextA, ownerA.userId, order.id))
              .status,
            "RECEIVED",
          );
          assert.equal(
            (await purchaseOrders.receipts(contextA, ownerA.userId, order.id))
              .length,
            2,
          );
          const orderAudit = await prisma.auditEvent.findMany({
            where: {
              organizationId: contextA.organizationId,
              entityType: "PURCHASE_ORDER",
              entityId: order.id,
            },
            select: { action: true },
          });
          assert.deepEqual(
            new Set(orderAudit.map((event) => event.action)),
            new Set([
              "CREATED",
              "UPDATED",
              "SUBMITTED",
              "PARTIALLY_RECEIVED",
              "RECEIVED",
            ]),
          );
          assert.equal(
            (
              await prisma.inventoryBalance.findUniqueOrThrow({
                where: {
                  organizationId_warehouseId_productId: {
                    organizationId: contextA.organizationId,
                    warehouseId: warehouse.id,
                    productId: receivingProduct.id,
                  },
                },
              })
            ).onHand.toString(),
            "10",
          );
          assert.equal(
            await prisma.outboxEvent.count({
              where: {
                organizationId: contextA.organizationId,
                eventType: "procurement.goods-receipt.posted",
                aggregateId: { in: [firstReceipt.id, secondReceipt.id] },
              },
            }),
            2,
          );
          const concurrentProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Concurrent receiving item",
              sku: `CONCURRENT-RECEIVE-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          const concurrentOrder = await purchaseOrders.create(
            contextA,
            ownerA.userId,
            {
              supplierId: supplier.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                {
                  productId: concurrentProduct.id,
                  unitId: unit.id,
                  quantity: "5",
                  unitCost: "4",
                },
              ],
            },
          );
          await purchaseOrders.submit(
            contextA,
            ownerA.userId,
            concurrentOrder.id,
          );
          const concurrentResults = await Promise.allSettled([
            purchaseOrders.receive(
              contextA,
              ownerA.userId,
              concurrentOrder.id,
              "concurrent-a",
              {
                lines: [
                  {
                    purchaseOrderLineId: concurrentOrder.lines[0].id,
                    quantity: "4",
                  },
                ],
              },
            ),
            purchaseOrders.receive(
              contextA,
              ownerA.userId,
              concurrentOrder.id,
              "concurrent-b",
              {
                lines: [
                  {
                    purchaseOrderLineId: concurrentOrder.lines[0].id,
                    quantity: "4",
                  },
                ],
              },
            ),
          ]);
          assert.equal(
            concurrentResults.filter((result) => result.status === "fulfilled")
              .length,
            1,
          );
          assert.equal(
            concurrentResults.filter((result) => result.status === "rejected")
              .length,
            1,
          );
          assert.notEqual(concurrentOrder.number, order.number);
          assert.equal(
            (
              await prisma.inventoryBalance.findUniqueOrThrow({
                where: {
                  organizationId_warehouseId_productId: {
                    organizationId: contextA.organizationId,
                    warehouseId: warehouse.id,
                    productId: concurrentProduct.id,
                  },
                },
              })
            ).onHand.toString(),
            "4",
          );
          const rollbackProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Receipt rollback item",
              sku: `RECEIPT-ROLLBACK-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          const rollbackOrder = await purchaseOrders.create(
            contextA,
            ownerA.userId,
            {
              supplierId: supplier.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                {
                  productId: rollbackProduct.id,
                  unitId: unit.id,
                  quantity: "2",
                  unitCost: "1",
                },
              ],
            },
          );
          await purchaseOrders.submit(
            contextA,
            ownerA.userId,
            rollbackOrder.id,
          );
          const originalTransaction = prisma.$transaction.bind(prisma);
          prisma.$transaction = (callback, ...args) =>
            originalTransaction(
              (tx) =>
                callback(
                  new Proxy(tx, {
                    get(target, property, receiver) {
                      const value = Reflect.get(target, property, receiver);
                      if (property === "outboxEvent")
                        return new Proxy(value, {
                          get(delegate, method, modelReceiver) {
                            if (method === "create")
                              return async ({ data }) => {
                                if (
                                  data.eventType ===
                                  "procurement.goods-receipt.posted"
                                )
                                  throw new Error(
                                    "injected receipt outbox failure",
                                  );
                                return delegate.create({ data });
                              };
                            const result = Reflect.get(
                              delegate,
                              method,
                              modelReceiver,
                            );
                            return typeof result === "function"
                              ? result.bind(delegate)
                              : result;
                          },
                        });
                      return typeof value === "function"
                        ? value.bind(target)
                        : value;
                    },
                  }),
                ),
              ...args,
            );
          try {
            await assert.rejects(
              purchaseOrders.receive(
                contextA,
                ownerA.userId,
                rollbackOrder.id,
                "receipt-rollback",
                {
                  lines: [
                    {
                      purchaseOrderLineId: rollbackOrder.lines[0].id,
                      quantity: "1",
                    },
                  ],
                },
              ),
            );
          } finally {
            prisma.$transaction = originalTransaction;
          }
          assert.equal(
            await prisma.goodsReceipt.count({
              where: {
                organizationId: contextA.organizationId,
                purchaseOrderId: rollbackOrder.id,
              },
            }),
            0,
          );
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                productId: rollbackProduct.id,
              },
            }),
            0,
          );
          assert.equal(
            await prisma.inventoryBalance.count({
              where: {
                organizationId: contextA.organizationId,
                productId: rollbackProduct.id,
              },
            }),
            0,
          );
          const cancelDraft = await purchaseOrders.create(
            contextA,
            ownerA.userId,
            {
              supplierId: supplier.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                {
                  productId: receivingProduct.id,
                  unitId: unit.id,
                  quantity: "1",
                  unitCost: "3",
                },
              ],
            },
          );
          assert.equal(
            (
              await purchaseOrders.cancel(
                contextA,
                ownerA.userId,
                cancelDraft.id,
              )
            ).status,
            "CANCELLED",
          );
          await assert.rejects(
            purchaseOrders.submit(contextA, ownerA.userId, cancelDraft.id),
            (error) => error.getStatus() === 409,
          );
        },
      );
      await t.test(
        "ledger posting, idempotency, costing, immutability, reservation floor and reconciliation",
        async () => {
          const openingProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Opening item",
              sku: `OPEN-${randomUUID()}`,
              baseUnitId: unit.id,
            },
          );
          const opening = await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: openingProduct.id,
              documentType: "OPENING",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "4",
            },
          );
          assert.equal(opening.movementType, "OPENING_BALANCE");
          await assert.rejects(
            inventory.postWarehouseMovement(
              contextA,
              ownerA.userId,
              `foreign-${randomUUID()}`,
              {
                warehouseId: warehouse.id,
                productId: foreignProduct.id,
                documentType: "TEST",
                documentId: randomUUID(),
                movementType: "RECEIPT",
                quantityDelta: "1",
              },
            ),
            (e) => e.getStatus() === 404,
          );
          const receipt = (key, quantity, cost) =>
            inventory.postWarehouseMovement(contextA, ownerA.userId, key, {
              warehouseId: warehouse.id,
              productId: stockProduct.id,
              documentType: "TEST_RECEIPT",
              documentId: randomUUID(),
              movementType: "RECEIPT",
              quantityDelta: quantity,
              costPerBaseUnit: cost,
              costCurrency: "NGN",
            });
          const first = await receipt(`receipt-${randomUUID()}`, "10", "2");
          const secondKey = `receipt-${randomUUID()}`;
          const secondPayload = {
            warehouseId: warehouse.id,
            productId: stockProduct.id,
            documentType: "TEST_RECEIPT",
            documentId: randomUUID(),
            movementType: "RECEIPT",
            quantityDelta: "10",
            costPerBaseUnit: "4",
            costCurrency: "NGN",
          };
          const second = await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            secondKey,
            secondPayload,
          );
          assert.equal(
            (
              await inventory.postWarehouseMovement(
                contextA,
                ownerA.userId,
                secondKey,
                secondPayload,
              )
            ).id,
            second.id,
          );
          await assert.rejects(
            inventory.postWarehouseMovement(
              contextA,
              ownerA.userId,
              secondKey,
              { ...secondPayload, quantityDelta: "9" },
            ),
            (e) => e.getStatus() === 409,
          );
          const balance = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: stockProduct.id,
              },
            },
          });
          assert.equal(balance.onHand.toString(), "20");
          assert.equal(balance.averageCost.toString(), "3");
          await assert.rejects(
            prisma.stockMovement.update({
              where: { id: second.id },
              data: { documentType: "ALTERED" },
            }),
          );
          await assert.rejects(
            prisma.stockMovement.delete({ where: { id: second.id } }),
          );
          await prisma.inventoryBalance.update({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: stockProduct.id,
              },
            },
            data: { reserved: new Prisma.Decimal("19") },
          });
          const belowReserved = await adjustments.create(
            contextA,
            ownerA.userId,
            warehouse.id,
            {
              productId: stockProduct.id,
              countedQuantity: "18",
              reason: "Reserved floor test",
            },
          );
          await assert.rejects(
            adjustments.post(
              contextA,
              ownerA.userId,
              warehouse.id,
              belowReserved.id,
            ),
            (e) => e.getStatus() === 409,
          );
          await prisma.inventoryBalance.update({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: stockProduct.id,
              },
            },
            data: { reserved: new Prisma.Decimal("2") },
          });
          const fulfillment = await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `fulfillment-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: stockProduct.id,
              documentType: "TEST_SALE",
              documentId: randomUUID(),
              movementType: "SALE_FULFILLMENT",
              quantityDelta: "-2",
              reservedDelta: "-2",
            },
          );
          assert.equal(fulfillment.movementType, "SALE_FULFILLMENT");
          await prisma.inventoryBalance.update({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: stockProduct.id,
              },
            },
            data: { reserved: new Prisma.Decimal("0") },
          });
          assert.equal(
            (await read.reconcile(contextA, warehouse.id)).consistent,
            true,
          );
          assert.equal(first.movementType, "RECEIPT");
        },
      );

      await t.test(
        "adjustment posting is atomic, idempotent, stale-safe, and audited",
        async () => {
          const count1 = await adjustments.create(
            contextA,
            ownerA.userId,
            warehouse.id,
            {
              productId: stockProduct.id,
              countedQuantity: "17",
              reason: "Cycle count",
            },
          );
          const count2 = await adjustments.create(
            contextA,
            ownerA.userId,
            warehouse.id,
            {
              productId: stockProduct.id,
              countedQuantity: "16",
              reason: "Second count",
            },
          );
          const outcomes = await Promise.allSettled([
            adjustments.post(contextA, ownerA.userId, warehouse.id, count1.id),
            adjustments.post(contextA, ownerA.userId, warehouse.id, count2.id),
          ]);
          assert.equal(
            outcomes.filter((x) => x.status === "fulfilled").length,
            1,
          );
          assert.equal(
            outcomes.filter((x) => x.status === "rejected").length,
            1,
          );
          const savedCounts = await prisma.stockAdjustment.findMany({
            where: {
              organizationId: contextA.organizationId,
              productId: stockProduct.id,
            },
          });
          assert.equal(
            savedCounts.filter((x) => x.status === "POSTED").length,
            1,
          );
          await assert.rejects(
            adjustments.create(contextB, ownerB.userId, warehouse.id, {
              productId: stockProduct.id,
              countedQuantity: "17",
              reason: "Foreign organization count attempt",
            }),
            (error) => error.getStatus() === 404,
            "an adjustment cannot use another organization's warehouse",
          );
          await assert.rejects(
            adjustments.post(contextB, ownerB.userId, warehouse.id, count1.id),
            (error) => error.getStatus() === 404,
            "an adjustment cannot be posted from another organization",
          );
          const movementCount = await prisma.stockMovement.count({
            where: {
              organizationId: contextA.organizationId,
              productId: stockProduct.id,
            },
          });
          assert.equal(movementCount, 4);
          assert.ok(
            await prisma.auditEvent.findFirst({
              where: {
                organizationId: contextA.organizationId,
                entityType: "STOCK_ADJUSTMENT",
                action: "COUNT_RECORDED",
              },
            }),
          );
          assert.ok(
            await prisma.outboxEvent.findFirst({
              where: {
                organizationId: contextA.organizationId,
                eventType: "inventory.movement.posted",
              },
            }),
          );
          assert.equal(
            (await read.reconcile(contextA, warehouse.id)).consistent,
            true,
          );
          const history = await read.listMovements(contextA, warehouse.id, {
            page: 1,
            page_size: 20,
          });
          assert.ok(
            history.data.some(
              (movement) =>
                movement.movementType === "ADJUSTMENT" &&
                movement.productId === stockProduct.id,
            ),
          );
        },
      );

      await t.test(
        "failed outbox write rolls back movement, balance and idempotency",
        async () => {
          const key = `rollback-${randomUUID()}`;
          const before = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: stockProduct.id,
              },
            },
          });
          const movementCount = await prisma.stockMovement.count({
            where: {
              organizationId: contextA.organizationId,
              productId: stockProduct.id,
            },
          });
          const original = prisma.$transaction.bind(prisma);
          prisma.$transaction = (callback, ...args) =>
            original(
              (tx) =>
                callback(
                  new Proxy(tx, {
                    get(target, property, receiver) {
                      const value = Reflect.get(target, property, receiver);
                      if (property === "outboxEvent")
                        return new Proxy(value, {
                          get(delegate, method, modelReceiver) {
                            if (method === "create")
                              return async () => {
                                throw new Error("injected outbox failure");
                              };
                            const result = Reflect.get(
                              delegate,
                              method,
                              modelReceiver,
                            );
                            return typeof result === "function"
                              ? result.bind(delegate)
                              : result;
                          },
                        });
                      return typeof value === "function"
                        ? value.bind(target)
                        : value;
                    },
                  }),
                ),
              ...args,
            );
          try {
            await assert.rejects(
              inventory.postWarehouseMovement(contextA, ownerA.userId, key, {
                warehouseId: warehouse.id,
                productId: stockProduct.id,
                documentType: "ROLLBACK",
                documentId: randomUUID(),
                movementType: "RECEIPT",
                quantityDelta: "1",
                costPerBaseUnit: "3",
                costCurrency: "NGN",
              }),
              /injected outbox failure/,
            );
          } finally {
            prisma.$transaction = original;
          }
          const after = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: stockProduct.id,
              },
            },
          });
          assert.equal(after.onHand.toString(), before.onHand.toString());
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                productId: stockProduct.id,
              },
            }),
            movementCount,
          );
          assert.equal(
            await prisma.idempotencyRecord.findUnique({
              where: {
                organizationId_key: {
                  organizationId: contextA.organizationId,
                  key,
                },
              },
            }),
            null,
          );
        },
      );
      await t.test(
        "warehouse transfer dispatch, partial/full receipt, replay, and tenant scope",
        async () => {
          const destination = await locations.createWarehouse(
            contextA,
            ownerA.userId,
            {
              branchId: branch.id,
              name: "Transfer destination",
              code: `TD-${randomUUID().slice(0, 8)}`,
            },
          );
          const clerkUserId = randomUUID();
          const clerkEmail = `transfer-clerk-${clerkUserId}@example.test`;
          await prisma.user.create({
            data: {
              id: clerkUserId,
              email: clerkEmail,
              emailNormalized: clerkEmail,
              passwordHash: "integration-only",
              status: "ACTIVE",
              emailVerifiedAt: new Date(),
            },
          });
          const clerkMembership = await prisma.membership.create({
            data: {
              organizationId: contextA.organizationId,
              userId: clerkUserId,
              role: "WAREHOUSE_CLERK",
            },
          });
          const clerkContext = {
            organizationId: contextA.organizationId,
            membershipId: clerkMembership.id,
            userId: clerkUserId,
            role: "WAREHOUSE_CLERK",
          };
          await prisma.membershipWarehouseGrant.create({
            data: {
              organizationId: contextA.organizationId,
              userId: clerkUserId,
              warehouseId: warehouse.id,
            },
          });
          const clerkDraft = {
            sourceWarehouseId: warehouse.id,
            destinationWarehouseId: destination.id,
            lines: [{ productId: stockProduct.id, quantity: "1" }],
          };
          await assert.rejects(
            transfers.create(clerkContext, clerkUserId, clerkDraft),
            (error) => error.getStatus() === 404,
          );
          await prisma.membershipWarehouseGrant.create({
            data: {
              organizationId: contextA.organizationId,
              userId: clerkUserId,
              warehouseId: destination.id,
            },
          });
          const permittedDraft = await transfers.create(
            clerkContext,
            clerkUserId,
            clerkDraft,
          );
          assert.equal(permittedDraft.status, "DRAFT");
          await transfers.cancel(clerkContext, clerkUserId, permittedDraft.id);
          const transferProduct = await catalog.createProduct(
            contextA,
            ownerA.userId,
            {
              name: "Transfer item",
              sku: `TRANSFER-${randomUUID()}`,
              baseUnitId: unit.id,
              defaultCost: "2.5000",
              costCurrency: "NGN",
            },
          );
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `transfer-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: transferProduct.id,
              documentType: "OPENING",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "10",
              costPerBaseUnit: "2.5",
              costCurrency: "NGN",
            },
          );
          let transfer = await transfers.create(contextA, ownerA.userId, {
            sourceWarehouseId: warehouse.id,
            destinationWarehouseId: destination.id,
            lines: [{ productId: transferProduct.id, quantity: "10" }],
          });
          assert.equal(transfer.status, "DRAFT");
          await assert.rejects(
            transfers.get(contextB, transfer.id),
            (error) => error.getStatus() === 404,
          );
          await transfers.submit(contextA, ownerA.userId, transfer.id);
          const dispatchKey = `transfer-dispatch-${randomUUID()}`;
          await transfers.dispatch(
            contextA,
            ownerA.userId,
            transfer.id,
            dispatchKey,
          );
          await transfers.dispatch(
            contextA,
            ownerA.userId,
            transfer.id,
            dispatchKey,
          );
          transfer = await transfers.get(contextA, transfer.id);
          assert.equal(transfer.status, "IN_TRANSIT");
          const sourceAfterDispatch =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: warehouse.id,
                  productId: transferProduct.id,
                },
              },
            });
          assert.equal(sourceAfterDispatch.onHand.toString(), "0");
          assert.equal(sourceAfterDispatch.inTransit.toString(), "10");
          await assert.rejects(
            transfers.receive(
              contextA,
              ownerA.userId,
              transfer.id,
              `transfer-too-much-${randomUUID()}`,
              {
                lines: [
                  { transferLineId: transfer.lines[0].id, quantity: "11" },
                ],
              },
            ),
            (error) => error.getStatus() === 409,
          );
          const firstKey = `transfer-receipt-${randomUUID()}`;
          const firstInput = {
            lines: [{ transferLineId: transfer.lines[0].id, quantity: "4" }],
          };
          await transfers.receive(
            contextA,
            ownerA.userId,
            transfer.id,
            firstKey,
            firstInput,
          );
          await transfers.receive(
            contextA,
            ownerA.userId,
            transfer.id,
            firstKey,
            firstInput,
          );
          transfer = await transfers.get(contextA, transfer.id);
          assert.equal(transfer.status, "PARTIALLY_RECEIVED");
          await transfers.receive(
            contextA,
            ownerA.userId,
            transfer.id,
            `transfer-receipt-${randomUUID()}`,
            {
              lines: [{ transferLineId: transfer.lines[0].id, quantity: "6" }],
            },
          );
          transfer = await transfers.get(contextA, transfer.id);
          assert.equal(transfer.status, "RECEIVED");
          const source = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: transferProduct.id,
              },
            },
          });
          const target = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: destination.id,
                productId: transferProduct.id,
              },
            },
          });
          assert.equal(source.inTransit.toString(), "0");
          assert.equal(target.onHand.toString(), "10");
          assert.equal(target.averageCost.toString(), "2.5");
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                documentType: "STOCK_TRANSFER",
                documentId: transfer.id,
              },
            }),
            3,
          );
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `transfer-concurrent-stock-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: transferProduct.id,
              documentType: "RECEIPT",
              documentId: randomUUID(),
              movementType: "RECEIPT",
              quantityDelta: "2",
              costPerBaseUnit: "2.5",
              costCurrency: "NGN",
            },
          );
          const concurrent = await transfers.create(contextA, ownerA.userId, {
            sourceWarehouseId: warehouse.id,
            destinationWarehouseId: destination.id,
            lines: [{ productId: transferProduct.id, quantity: "2" }],
          });
          await transfers.submit(contextA, ownerA.userId, concurrent.id);
          await transfers.dispatch(
            contextA,
            ownerA.userId,
            concurrent.id,
            `dispatch-${randomUUID()}`,
          );
          const concurrentDetail = await transfers.get(contextA, concurrent.id);
          await admin.query(
            `CREATE FUNCTION "${schema}".fail_transfer_receipt_outbox() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.event_type = 'inventory.transfer.received' THEN RAISE EXCEPTION 'injected transfer receipt outbox failure'; END IF; RETURN NEW; END; $$`,
          );
          await admin.query(
            `CREATE TRIGGER fail_transfer_receipt_outbox BEFORE INSERT ON "${schema}".outbox_events FOR EACH ROW EXECUTE FUNCTION "${schema}".fail_transfer_receipt_outbox()`,
          );
          const failedKey = `receipt-rollback-${randomUUID()}`;
          await assert.rejects(
            transfers.receive(
              contextA,
              ownerA.userId,
              concurrent.id,
              failedKey,
              {
                lines: [
                  {
                    transferLineId: concurrentDetail.lines[0].id,
                    quantity: "2",
                  },
                ],
              },
            ),
            /injected transfer receipt outbox failure/,
          );
          await admin.query(
            `DROP TRIGGER fail_transfer_receipt_outbox ON "${schema}".outbox_events`,
          );
          await admin.query(
            `DROP FUNCTION "${schema}".fail_transfer_receipt_outbox()`,
          );
          const rollbackBalance =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: destination.id,
                  productId: transferProduct.id,
                },
              },
            });
          assert.equal(rollbackBalance.onHand.toString(), "10");
          assert.equal(
            await prisma.stockTransferReceipt.count({
              where: {
                organizationId: contextA.organizationId,
                transferId: concurrent.id,
              },
            }),
            0,
          );
          assert.equal(
            await prisma.idempotencyRecord.findUnique({
              where: {
                organizationId_key: {
                  organizationId: contextA.organizationId,
                  key: failedKey,
                },
              },
            }),
            null,
          );
          const competingReceipts = await Promise.allSettled([
            transfers.receive(
              contextA,
              ownerA.userId,
              concurrent.id,
              `receipt-a-${randomUUID()}`,
              {
                lines: [
                  {
                    transferLineId: concurrentDetail.lines[0].id,
                    quantity: "2",
                  },
                ],
              },
            ),
            transfers.receive(
              contextA,
              ownerA.userId,
              concurrent.id,
              `receipt-b-${randomUUID()}`,
              {
                lines: [
                  {
                    transferLineId: concurrentDetail.lines[0].id,
                    quantity: "2",
                  },
                ],
              },
            ),
          ]);
          assert.equal(
            competingReceipts.filter((result) => result.status === "fulfilled")
              .length,
            1,
          );
          const concurrentTarget =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: destination.id,
                  productId: transferProduct.id,
                },
              },
            });
          assert.equal(concurrentTarget.onHand.toString(), "12");
          assert.equal(
            (await transfers.get(contextA, concurrent.id)).status,
            "RECEIVED",
          );
          await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `transfer-dispatch-race-stock-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: transferProduct.id,
              documentType: "RECEIPT",
              documentId: randomUUID(),
              movementType: "RECEIPT",
              quantityDelta: "3",
              costPerBaseUnit: "2.5",
              costCurrency: "NGN",
            },
          );
          const dispatchDrafts = await Promise.all(
            [1, 2].map(() =>
              transfers.create(contextA, ownerA.userId, {
                sourceWarehouseId: warehouse.id,
                destinationWarehouseId: destination.id,
                lines: [{ productId: transferProduct.id, quantity: "2" }],
              }),
            ),
          );
          await Promise.all(
            dispatchDrafts.map((draft) =>
              transfers.submit(contextA, ownerA.userId, draft.id),
            ),
          );
          const dispatchResults = await Promise.allSettled(
            dispatchDrafts.map((draft) =>
              transfers.dispatch(
                contextA,
                ownerA.userId,
                draft.id,
                `dispatch-race-${randomUUID()}`,
              ),
            ),
          );
          assert.equal(
            dispatchResults.filter((result) => result.status === "fulfilled")
              .length,
            1,
          );
          const finalSource = await prisma.inventoryBalance.findUniqueOrThrow({
            where: {
              organizationId_warehouseId_productId: {
                organizationId: contextA.organizationId,
                warehouseId: warehouse.id,
                productId: transferProduct.id,
              },
            },
          });
          assert.equal(finalSource.onHand.toString(), "1");
          assert.equal(finalSource.inTransit.toString(), "2");
        },
      );
      await t.test(
        "stock reconciliation investigation: concurrent receipts, reservations, transfers, and count correction",
        async () => {
          const reconBranch = await locations.createBranch(
            contextA,
            ownerA.userId,
            { name: `Reconciliation ${randomUUID()}` },
          );
          const reconWarehouse = await locations.createWarehouse(
            contextA,
            ownerA.userId,
            {
              branchId: reconBranch.id,
              name: `Reconciliation ${randomUUID()}`,
              code: `RC-${randomUUID().slice(0, 8)}`,
            },
          );
          const reconProducts = await Promise.all(
            ["Widget A", "Widget B"].map((name) =>
              catalog.createProduct(contextA, ownerA.userId, {
                name: `${name} ${randomUUID()}`,
                sku: `RECON-${randomUUID()}`,
                baseUnitId: unit.id,
              }),
            ),
          );
          const [productA, productB] = reconProducts;
          const postReceipt = (productId, key, quantity) =>
            inventory.postWarehouseMovement(contextA, ownerA.userId, key, {
              warehouseId: warehouse.id,
              productId,
              documentType: "RECON_INVESTIGATION_RECEIPT",
              documentId: randomUUID(),
              movementType: "RECEIPT",
              quantityDelta: quantity,
              costPerBaseUnit: "2.5000",
              costCurrency: "NGN",
            });

          const openingA = await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `recon-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: productA.id,
              documentType: "RECON_INVESTIGATION_OPENING",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "10",
              costPerBaseUnit: "2.5000",
              costCurrency: "NGN",
            },
          );
          const openingB = await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            `recon-opening-${randomUUID()}`,
            {
              warehouseId: warehouse.id,
              productId: productB.id,
              documentType: "RECON_INVESTIGATION_OPENING",
              documentId: randomUUID(),
              movementType: "OPENING_BALANCE",
              quantityDelta: "6",
              costPerBaseUnit: "2.5000",
              costCurrency: "NGN",
            },
          );
          assert.equal(openingA.quantityDelta.toString(), "10");
          assert.equal(openingB.quantityDelta.toString(), "6");

          const replayKey = `recon-receipt-replay-${randomUUID()}`;
          const receipt = await postReceipt(productA.id, replayKey, "2");
          const replay = await inventory.postWarehouseMovement(
            contextA,
            ownerA.userId,
            replayKey,
            {
              warehouseId: warehouse.id,
              productId: productA.id,
              documentType: "RECON_INVESTIGATION_RECEIPT",
              documentId: receipt.documentId,
              movementType: "RECEIPT",
              quantityDelta: "2",
              costPerBaseUnit: "2.5000",
              costCurrency: "NGN",
            },
          );
          assert.equal(replay.id, receipt.id);
          const concurrentReceipts = await Promise.all([
            postReceipt(productA.id, `recon-concurrent-${randomUUID()}`, "1"),
            postReceipt(productA.id, `recon-concurrent-${randomUUID()}`, "2"),
          ]);
          assert.equal(concurrentReceipts.length, 2);
          assert.equal(
            await prisma.stockMovement.count({
              where: {
                organizationId: contextA.organizationId,
                id: receipt.id,
              },
            }),
            1,
          );

          const customer = await customers.create(contextA, ownerA.userId, {
            name: `Reconciliation customer ${randomUUID()}`,
          });
          const order = await salesOrders.create(
            contextA,
            ownerA.userId,
            {
              customerId: customer.id,
              warehouseId: warehouse.id,
              currency: "NGN",
              lines: [
                { productId: productA.id, quantity: "4", unitPrice: "5" },
              ],
            },
            `recon-sales-order-${randomUUID()}`,
          );
          await salesOrders.confirm(
            contextA,
            ownerA.userId,
            order.id,
            `recon-confirm-${randomUUID()}`,
          );
          const reservedBalance =
            await prisma.inventoryBalance.findUniqueOrThrow({
              where: {
                organizationId_warehouseId_productId: {
                  organizationId: contextA.organizationId,
                  warehouseId: warehouse.id,
                  productId: productA.id,
                },
              },
            });
          assert.equal(reservedBalance.onHand.toString(), "15");
          assert.equal(reservedBalance.reserved.toString(), "4");
          await salesOrders.pick(
            contextA,
            ownerA.userId,
            order.id,
            `recon-pick-${randomUUID()}`,
            {
              lines: [{ salesOrderLineId: order.lines[0].id, quantity: "3" }],
            },
          );
          await salesOrders.fulfill(
            contextA,
            ownerA.userId,
            order.id,
            `recon-fulfill-${randomUUID()}`,
            {
              lines: [{ salesOrderLineId: order.lines[0].id, quantity: "2" }],
            },
          );

          const transfer = await transfers.create(contextA, ownerA.userId, {
            sourceWarehouseId: warehouse.id,
            destinationWarehouseId: reconWarehouse.id,
            lines: [{ productId: productB.id, quantity: "3" }],
          });
          await transfers.submit(contextA, ownerA.userId, transfer.id);
          await transfers.dispatch(
            contextA,
            ownerA.userId,
            transfer.id,
            `recon-dispatch-${randomUUID()}`,
          );
          const transferDetail = await transfers.get(contextA, transfer.id);
          await transfers.receive(
            contextA,
            ownerA.userId,
            transfer.id,
            `recon-receive-${randomUUID()}`,
            {
              lines: [
                { transferLineId: transferDetail.lines[0].id, quantity: "3" },
              ],
            },
          );

          const countUp = await adjustments.create(
            contextA,
            ownerA.userId,
            warehouse.id,
            {
              productId: productB.id,
              countedQuantity: "4",
              reason: "Synthetic investigation count correction",
            },
          );
          await adjustments.post(
            contextA,
            ownerA.userId,
            warehouse.id,
            countUp.id,
          );
          const countCorrection = await adjustments.create(
            contextA,
            ownerA.userId,
            warehouse.id,
            {
              productId: productB.id,
              countedQuantity: "3",
              reason: "Synthetic correction to prior count",
            },
          );
          await adjustments.post(
            contextA,
            ownerA.userId,
            warehouse.id,
            countCorrection.id,
          );

          const reconciliation = await prisma.$queryRaw`
            WITH keys AS (
              SELECT organization_id, warehouse_id, product_id
              FROM inventory_balances
              WHERE organization_id = ${contextA.organizationId}::uuid
                AND product_id IN (${productA.id}::uuid, ${productB.id}::uuid)
              UNION
              SELECT organization_id, warehouse_id, product_id
              FROM stock_movements
              WHERE organization_id = ${contextA.organizationId}::uuid
                AND product_id IN (${productA.id}::uuid, ${productB.id}::uuid)
            ), ledger AS (
              SELECT organization_id, warehouse_id, product_id,
                SUM(quantity_delta) AS quantity
              FROM stock_movements
              WHERE organization_id = ${contextA.organizationId}::uuid
                AND product_id IN (${productA.id}::uuid, ${productB.id}::uuid)
              GROUP BY organization_id, warehouse_id, product_id
            ), reservations AS (
              SELECT organization_id, warehouse_id, product_id,
                SUM(quantity - fulfilled_quantity - released_quantity) AS quantity
              FROM inventory_reservations
              WHERE organization_id = ${contextA.organizationId}::uuid
                AND product_id IN (${productA.id}::uuid, ${productB.id}::uuid)
              GROUP BY organization_id, warehouse_id, product_id
            ), transit AS (
              SELECT t.organization_id, t.source_warehouse_id AS warehouse_id,
                tl.product_id, SUM(dl.quantity) - COALESCE(SUM(rl.quantity), 0) AS quantity
              FROM stock_transfers t
              JOIN stock_transfer_lines tl
                ON tl.organization_id = t.organization_id AND tl.transfer_id = t.id
              JOIN stock_transfer_dispatches d
                ON d.organization_id = t.organization_id AND d.transfer_id = t.id
              JOIN stock_transfer_dispatch_lines dl
                ON dl.organization_id = d.organization_id AND dl.transfer_line_id = tl.id
              LEFT JOIN stock_transfer_receipt_lines rl
                ON rl.organization_id = tl.organization_id AND rl.transfer_line_id = tl.id
              WHERE t.organization_id = ${contextA.organizationId}::uuid
                AND tl.product_id IN (${productA.id}::uuid, ${productB.id}::uuid)
              GROUP BY t.organization_id, t.source_warehouse_id, tl.product_id
            )
            SELECT k.warehouse_id, k.product_id,
              COALESCE(b.on_hand, 0::numeric) AS balance_on_hand,
              COALESCE(l.quantity, 0::numeric) AS ledger_on_hand,
              COALESCE(b.reserved, 0::numeric) AS balance_reserved,
              COALESCE(r.quantity, 0::numeric) AS reservation_open,
              COALESCE(b.in_transit, 0::numeric) AS balance_in_transit,
              COALESCE(x.quantity, 0::numeric) AS transfer_in_transit
            FROM keys k
            LEFT JOIN inventory_balances b USING (organization_id, warehouse_id, product_id)
            LEFT JOIN ledger l USING (organization_id, warehouse_id, product_id)
            LEFT JOIN reservations r USING (organization_id, warehouse_id, product_id)
            LEFT JOIN transit x USING (organization_id, warehouse_id, product_id)
            ORDER BY k.warehouse_id, k.product_id
          `;
          assert.ok(reconciliation.length >= 3);
          for (const row of reconciliation) {
            assert.equal(
              row.balance_on_hand.toString(),
              row.ledger_on_hand.toString(),
              `on-hand mismatch for ${row.warehouse_id}/${row.product_id}`,
            );
            assert.equal(
              row.balance_reserved.toString(),
              row.reservation_open.toString(),
              `reservation mismatch for ${row.warehouse_id}/${row.product_id}`,
            );
            assert.equal(
              row.balance_in_transit.toString(),
              row.transfer_in_transit.toString(),
              `in-transit mismatch for ${row.warehouse_id}/${row.product_id}`,
            );
            assert.ok(row.balance_on_hand.greaterThanOrEqualTo(0));
            assert.ok(row.balance_reserved.greaterThanOrEqualTo(0));
            assert.ok(
              row.balance_on_hand.greaterThanOrEqualTo(row.balance_reserved),
            );
            assert.ok(row.balance_in_transit.greaterThanOrEqualTo(0));
          }
          const expectedFinals = new Map([
            [`${warehouse.id}:${productA.id}`, ["13", "2", "0"]],
            [`${warehouse.id}:${productB.id}`, ["3", "0", "0"]],
            [`${reconWarehouse.id}:${productB.id}`, ["3", "0", "0"]],
          ]);
          for (const row of reconciliation) {
            const expected = expectedFinals.get(
              `${row.warehouse_id}:${row.product_id}`,
            );
            assert.ok(expected, "scenario produced an unexpected balance key");
            assert.deepEqual(
              [
                row.balance_on_hand.toString(),
                row.balance_reserved.toString(),
                row.balance_in_transit.toString(),
              ],
              expected,
            );
          }
          assert.equal(reconciliation.length, expectedFinals.size);
          assert.equal(
            (
              await salesOrders.reconcileReservations(
                contextA,
                warehouse.id,
                productA.id,
              )
            ).reconciled,
            true,
          );
        },
      );
    } finally {
      if (prisma) await prisma.$disconnect();
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
      process.env.DATABASE_URL = baseUrl;
      if (baseSchema === undefined) delete process.env.DATABASE_SCHEMA;
      else process.env.DATABASE_SCHEMA = baseSchema;
    }
  },
);

async function seedOwner(prisma, label) {
  const id = randomUUID();
  const email = `${label}-${id}@example.test`;
  const user = await prisma.user.create({
    data: {
      email,
      emailNormalized: email,
      passwordHash: "integration-only",
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
    },
  });
  const organization = await prisma.organization.create({
    data: {
      name: `Integration ${label}`,
      slug: `${label}-${id.replaceAll("-", "")}`,
    },
  });
  const membership = await prisma.membership.create({
    data: { organizationId: organization.id, userId: user.id, role: "OWNER" },
  });
  return {
    userId: user.id,
    context: {
      organizationId: organization.id,
      membershipId: membership.id,
      userId: user.id,
      role: "OWNER",
    },
  };
}
