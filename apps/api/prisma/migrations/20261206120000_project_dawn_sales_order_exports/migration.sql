CREATE TABLE "sales_order_exports" (
  "id" UUID NOT NULL,
  "organization_id" UUID NOT NULL,
  "requested_by_user_id" UUID NOT NULL,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "payload_hash" CHAR(64) NOT NULL,
  "status" "ReportExportStatus" NOT NULL DEFAULT 'PENDING',
  "filters" JSONB NOT NULL,
  "warehouse_scope" JSONB NOT NULL,
  "batch_size" INTEGER NOT NULL DEFAULT 500,
  "row_count" INTEGER,
  "file_size_bytes" BIGINT,
  "object_key" VARCHAR(512),
  "last_error" VARCHAR(1000),
  "retry_sequence" INTEGER NOT NULL DEFAULT 0,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "requested_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "started_at" TIMESTAMPTZ(3),
  "completed_at" TIMESTAMPTZ(3),
  "expires_at" TIMESTAMPTZ(3),
  CONSTRAINT "sales_order_exports_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "sales_order_exports_batch_size_check" CHECK ("batch_size" BETWEEN 1 AND 5000),
  CONSTRAINT "sales_order_exports_row_count_check" CHECK ("row_count" IS NULL OR "row_count" >= 0),
  CONSTRAINT "sales_order_exports_attempt_count_check" CHECK ("attempt_count" >= 0),
  CONSTRAINT "sales_order_exports_retry_sequence_check" CHECK ("retry_sequence" >= 0),
  CONSTRAINT "sales_order_exports_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "sales_order_exports_requester_membership_fkey"
    FOREIGN KEY ("organization_id", "requested_by_user_id")
    REFERENCES "memberships"("organization_id", "user_id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "sales_order_exports_object_key_key"
  ON "sales_order_exports"("object_key");
CREATE UNIQUE INDEX "sales_order_exports_organization_id_id_key"
  ON "sales_order_exports"("organization_id", "id");
CREATE UNIQUE INDEX "sales_order_exports_organization_id_idempotency_key_key"
  ON "sales_order_exports"("organization_id", "idempotency_key");
CREATE INDEX "sales_order_exports_organization_id_requested_at_id_idx"
  ON "sales_order_exports"("organization_id", "requested_at", "id");
CREATE INDEX "sales_order_exports_status_requested_at_idx"
  ON "sales_order_exports"("status", "requested_at");
CREATE INDEX "sales_order_exports_status_expires_at_idx"
  ON "sales_order_exports"("status", "expires_at");

CREATE INDEX CONCURRENTLY "sales_orders_organization_id_created_at_id_export_idx"
  ON "sales_orders"("organization_id", "created_at" DESC, "id" DESC);
