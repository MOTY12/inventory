CREATE TYPE "SalesOrderExportStage" AS ENUM (
  'PREPARING',
  'COUNTING',
  'EXPORTING',
  'FINALIZING',
  'UPLOADING',
  'COMPLETED',
  'FAILED'
);

ALTER TABLE "sales_order_exports"
  ADD COLUMN "total_record_count" INTEGER,
  ADD COLUMN "completed_batches" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "progress_stage" "SalesOrderExportStage" NOT NULL DEFAULT 'PREPARING',
  ADD CONSTRAINT "sales_order_exports_total_record_count_check"
    CHECK ("total_record_count" IS NULL OR "total_record_count" >= 0),
  ADD CONSTRAINT "sales_order_exports_completed_batches_check"
    CHECK ("completed_batches" >= 0);
