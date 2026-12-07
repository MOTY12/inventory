"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Drawer } from "../../components/ui/drawer";
import { useSession } from "../auth/session-provider";

const exportsEndpoint = "/organizations/current/sales/order-exports";
const customersEndpoint = "/organizations/current/sales/customers";
const warehousesEndpoint = "/organizations/current/warehouses";

type Page<T> = { data: T[]; total: number };
type CustomerOption = { id: string; name: string };
type WarehouseOption = { id: string; name: string; code: string };
type ExportFilters = {
  q?: string;
  status?: string;
  customerId?: string;
  warehouseId?: string;
  from?: string;
  to?: string;
};
export type SalesOrderExportJob = {
  id: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "EXPIRED";
  progress_stage:
    | "PREPARING"
    | "COUNTING"
    | "EXPORTING"
    | "FINALIZING"
    | "UPLOADING"
    | "COMPLETED"
    | "FAILED";
  batch_size: number;
  row_count: number | null;
  processed_records: number;
  total_record_count: number | null;
  expected_batch_count: number | null;
  completed_batch_count: number;
  progress_percentage: number;
  elapsed_ms: number;
  record_count_changed: boolean;
  file_size_bytes: string | null;
  last_error: string | null;
  requested_at: string;
  started_at: string | null;
  completed_at: string | null;
  expires_at: string | null;
};
type ExportHistory = { data: SalesOrderExportJob[]; total: number };

function errorText(cause: unknown, fallback: string) {
  if (!(cause instanceof Error)) return fallback;
  if (/\bunauthorized\b|\b401\b/i.test(cause.message))
    return "Your session may have expired or may not have access to this organization. Sign in again or ask an organization admin to check your access.";
  return cause.message;
}

function displayDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function displayFileSize(value: string | null) {
  if (!value) return "File size unavailable";
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "File size unavailable";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let size = bytes / 1024;
  let unit = units[0];
  for (let index = 1; size >= 1024 && index < units.length; index += 1) {
    size /= 1024;
    unit = units[index];
  }
  return `${size.toFixed(1)} ${unit}`;
}

function displayElapsed(value: number) {
  const seconds = Math.floor(Math.max(0, value) / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours) return `${hours}h ${minutes}m ${remainingSeconds}s`;
  if (minutes) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

function progressStageMessage(job: SalesOrderExportJob) {
  if (job.status === "FAILED") return "Export failed.";
  if (job.status === "EXPIRED") return "This export has expired.";
  switch (job.progress_stage) {
    case "PREPARING":
      return "Preparing export...";
    case "COUNTING":
      return "Counting sales orders...";
    case "EXPORTING":
      return "Exporting sales orders...";
    case "FINALIZING":
      return "Finalizing CSV file...";
    case "UPLOADING":
      return "Uploading CSV file...";
    case "COMPLETED":
      return "Export completed successfully.";
    case "FAILED":
      return "Export failed.";
  }
}

function ExportStatus({ status }: { status: SalesOrderExportJob["status"] }) {
  return (
    <span className={`report-status ${status.toLowerCase()}`} role="status">
      {status.toLowerCase().replaceAll("_", " ")}
    </span>
  );
}

export function SalesOrderExportDialog({
  currentFilters,
  onQueued,
}: {
  currentFilters: ExportFilters;
  onQueued: (job: SalesOrderExportJob) => void;
}) {
  const { organization, authenticatedRequest } = useSession();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<"all" | "filtered">("all");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submitLock = useRef(false);
  const idempotency = useRef<{ fingerprint: string; key: string } | null>(null);

  const begin = useCallback(async () => {
    setQuery(currentFilters.q ?? "");
    setStatus(currentFilters.status ?? "");
    setCustomerId(currentFilters.customerId ?? "");
    setWarehouseId(currentFilters.warehouseId ?? "");
    setFrom(currentFilters.from ?? "");
    setTo(currentFilters.to ?? "");
    const hasFilters = Object.values(currentFilters).some(Boolean);
    setScope(hasFilters ? "filtered" : "all");
    setError("");
    setOpen(true);
    if (!organization) return;
    setLoadingOptions(true);
    try {
      const [customerPage, warehousePage] = await Promise.all([
        authenticatedRequest<Page<CustomerOption>>(
          `${customersEndpoint}?page=1&page_size=100&status=ACTIVE`,
        ),
        authenticatedRequest<Page<WarehouseOption>>(
          `${warehousesEndpoint}?page=1&page_size=100&status=ACTIVE`,
        ),
      ]);
      setCustomers(customerPage.data);
      setWarehouses(warehousePage.data);
    } catch (cause) {
      setError(errorText(cause, "Could not load export filters."));
    } finally {
      setLoadingOptions(false);
    }
  }, [authenticatedRequest, currentFilters, organization]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!organization || submitLock.current) return;
    if (scope === "filtered" && from && to && from > to) {
      setError("The start date must be on or before the end date.");
      return;
    }
    const filters: ExportFilters =
      scope === "all"
        ? {}
        : {
            q: query.trim() || undefined,
            status: status || undefined,
            customerId: customerId || undefined,
            warehouseId: warehouseId || undefined,
            from: from || undefined,
            to: to ? `${to}T23:59:59.999Z` : undefined,
          };
    const payload = Object.fromEntries(
      Object.entries(filters).filter(([, value]) => value !== undefined),
    );
    const fingerprint = JSON.stringify(payload);
    if (idempotency.current?.fingerprint !== fingerprint)
      idempotency.current = { fingerprint, key: crypto.randomUUID() };

    submitLock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const job = await authenticatedRequest<SalesOrderExportJob>(
        exportsEndpoint,
        payload,
        "POST",
        { "Idempotency-Key": idempotency.current.key },
      );
      idempotency.current = null;
      setOpen(false);
      onQueued(job);
    } catch (cause) {
      setError(errorText(cause, "Could not queue this sales-order export."));
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        className="button button-secondary"
        disabled={!organization}
        onClick={() => void begin()}
        type="button"
      >
        Export CSV
      </button>
      <Drawer
        open={open}
        title="Export sales orders"
        description="Create a private CSV within your organization and current warehouse access. Large exports run in the background."
        onClose={() => {
          if (!submitting) setOpen(false);
        }}
      >
        <form
          className="ui-drawer-form"
          onSubmit={(event) => void submit(event)}
        >
          <fieldset className="sales-export-scope">
            <legend>Orders to export</legend>
            <label>
              <input
                checked={scope === "all"}
                name="sales-export-scope"
                onChange={() => setScope("all")}
                type="radio"
              />
              Export all sales orders
            </label>
            <label>
              <input
                checked={scope === "filtered"}
                name="sales-export-scope"
                onChange={() => setScope("filtered")}
                type="radio"
              />
              Export using current filters
            </label>
          </fieldset>

          <div className="ui-drawer-form-grid sales-export-filter-grid">
            <label>
              Order number
              <input
                disabled={scope === "all"}
                maxLength={100}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search order number"
                value={query}
              />
            </label>
            <label>
              Order status
              <select
                disabled={scope === "all"}
                onChange={(event) => setStatus(event.target.value)}
                value={status}
              >
                <option value="">All statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="CONFIRMED">Confirmed</option>
                <option value="PARTIALLY_FULFILLED">Partially fulfilled</option>
                <option value="FULFILLED">Fulfilled</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </label>
            <label>
              From date
              <input
                disabled={scope === "all"}
                onChange={(event) => setFrom(event.target.value)}
                type="date"
                value={from}
              />
            </label>
            <label>
              To date
              <input
                disabled={scope === "all"}
                onChange={(event) => setTo(event.target.value)}
                type="date"
                value={to}
              />
            </label>
            <label>
              Customer
              <select
                disabled={scope === "all" || loadingOptions}
                onChange={(event) => setCustomerId(event.target.value)}
                value={customerId}
              >
                <option value="">All customers</option>
                {customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Warehouse
              <select
                disabled={scope === "all" || loadingOptions}
                onChange={(event) => setWarehouseId(event.target.value)}
                value={warehouseId}
              >
                <option value="">All accessible warehouses</option>
                {warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>
                    {warehouse.name} ({warehouse.code})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {loadingOptions ? (
            <p className="report-export-feedback" role="status">
              Loading customers and accessible warehouses…
            </p>
          ) : null}
          {error ? (
            <p className="report-export-feedback error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="ui-drawer-actions">
            <button
              className="button button-secondary"
              disabled={submitting}
              onClick={() => setOpen(false)}
              type="button"
            >
              Cancel
            </button>
            <button
              className="button button-primary"
              disabled={submitting || loadingOptions || !organization}
              type="submit"
            >
              {submitting ? "Queueing…" : "Export CSV"}
            </button>
          </div>
        </form>
      </Drawer>
    </>
  );
}

function progressValue(job: SalesOrderExportJob) {
  return job.status === "COMPLETED" || job.status === "EXPIRED"
    ? 100
    : Math.min(99, Math.max(0, job.progress_percentage));
}

export function SalesOrderExportHistory({
  refreshKey = 0,
  focusedJobId,
  focusedJob,
  onSelectProgress,
  onProgressUpdate,
  onProgressRetry,
  onCloseProgress,
}: {
  refreshKey?: number;
  focusedJobId: string | null;
  focusedJob: SalesOrderExportJob | null;
  onSelectProgress: (job: SalesOrderExportJob) => void;
  onProgressUpdate: (job: SalesOrderExportJob) => void;
  onProgressRetry: () => void;
  onCloseProgress: () => void;
}) {
  const { organization, authenticatedRequest, authenticatedDownload } =
    useSession();
  const [jobs, setJobs] = useState<SalesOrderExportJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retryingId, setRetryingId] = useState("");
  const version = useRef(0);

  const load = useCallback(async () => {
    const current = ++version.current;
    if (!organization) {
      setJobs([]);
      setLoading(false);
      return;
    }
    try {
      const result = await authenticatedRequest<ExportHistory>(
        `${exportsEndpoint}?page=1&page_size=25`,
      );
      if (current !== version.current) return;
      setJobs(result.data);
      setError("");
    } catch (cause) {
      if (current === version.current)
        setError(errorText(cause, "Could not load export history."));
    } finally {
      if (current === version.current) setLoading(false);
    }
  }, [authenticatedRequest, organization]);

  useEffect(() => {
    void Promise.resolve().then(load);
    if (!organization) return;
    const timer = window.setInterval(() => void load(), 15000);
    return () => {
      window.clearInterval(timer);
      version.current += 1;
    };
  }, [load, organization, refreshKey]);

  const activeJobIds = jobs
    .filter((job) => job.status === "PENDING" || job.status === "PROCESSING")
    .map((job) => job.id);
  const activeJobKey = activeJobIds.join(",");

  useEffect(() => {
    const ids = activeJobKey.split(",").filter(Boolean);
    if (!organization || !ids.length) return;
    let cancelled = false;
    const poll = async () => {
      const results = await Promise.allSettled(
        ids.map((id) =>
          authenticatedRequest<SalesOrderExportJob>(`${exportsEndpoint}/${id}`),
        ),
      );
      if (cancelled) return;
      const updates = new Map<string, SalesOrderExportJob>();
      for (const result of results) {
        if (result.status === "fulfilled") {
          updates.set(result.value.id, result.value);
          if (result.value.id === focusedJobId) onProgressUpdate(result.value);
        }
      }
      if (updates.size)
        setJobs((current) => current.map((job) => updates.get(job.id) ?? job));
      if (results.some((result) => result.status === "rejected"))
        setError("Could not refresh one or more export statuses.");
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    activeJobKey,
    authenticatedRequest,
    focusedJobId,
    onProgressUpdate,
    organization,
  ]);

  async function download(job: SalesOrderExportJob) {
    try {
      const blob = await authenticatedDownload(
        `${exportsEndpoint}/${job.id}/download`,
      );
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `sales-orders-${job.id}.csv`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (cause) {
      setError(errorText(cause, "Could not download this sales-order CSV."));
    }
  }

  async function retry(job: SalesOrderExportJob) {
    setRetryingId(job.id);
    setError("");
    try {
      await authenticatedRequest(
        `${exportsEndpoint}/${job.id}/retry`,
        {},
        "POST",
      );
      await load();
    } catch (cause) {
      setError(errorText(cause, "Could not retry this export."));
    } finally {
      setRetryingId("");
    }
  }

  return (
    <section
      className="report-export-history"
      aria-label="Sales order export history"
    >
      <div className="report-section-heading">
        <div>
          <p className="eyebrow">PRIVATE DOWNLOADS</p>
          <h2>Sales order export history</h2>
        </div>
        <span>Organization scoped</span>
      </div>
      {error ? (
        <p className="report-export-feedback error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && jobs.length === 0 ? (
        <p className="report-export-empty" role="status">
          Loading export history…
        </p>
      ) : null}
      {!loading && jobs.length === 0 && !error ? (
        <p className="report-export-empty">
          No sales-order exports yet. Completed files are available here for a
          limited time.
        </p>
      ) : null}
      {jobs.length ? (
        <ul>
          {jobs.map((job) => {
            const downloadable =
              job.status === "COMPLETED" && job.expires_at !== null;
            return (
              <li className="sales-export-history-item" key={job.id}>
                <div className="sales-export-history-meta">
                  <strong>Sales-order export</strong>
                  <code>{job.id}</code>
                  <span>Requested {displayDate(job.requested_at)}</span>
                  <span>
                    {job.row_count === null
                      ? "Row count pending"
                      : `${job.row_count.toLocaleString()} rows`}
                    {" · "}
                    {displayFileSize(job.file_size_bytes)}
                    {" · Batch size "}
                    {job.batch_size}
                  </span>
                  {job.last_error && job.status === "FAILED" ? (
                    <span className="report-export-feedback error">
                      {job.last_error}
                    </span>
                  ) : null}
                  {job.status === "PENDING" || job.status === "PROCESSING" ? (
                    <>
                      <span className="sales-export-progress-copy">
                        {progressStageMessage(job)}{" "}
                        {job.processed_records.toLocaleString()}
                        {job.total_record_count === null
                          ? " orders processed so far."
                          : ` of ${job.total_record_count.toLocaleString()} expected orders.`}
                      </span>
                      <div
                        aria-label={`${progressValue(job).toFixed(1)} percent complete`}
                        aria-valuemax={100}
                        aria-valuemin={0}
                        aria-valuenow={progressValue(job)}
                        className="sales-export-progress-track sales-export-progress-track-compact"
                        role="progressbar"
                      >
                        <span
                          className="sales-export-progress-fill"
                          style={{ width: `${progressValue(job)}%` }}
                        />
                      </div>
                      <button
                        className="catalog-text-button"
                        onClick={() => onSelectProgress(job)}
                        type="button"
                      >
                        View progress
                      </button>
                    </>
                  ) : null}
                </div>
                <ExportStatus status={job.status} />
                <div className="sales-export-history-actions">
                  {job.status !== "PENDING" && job.status !== "PROCESSING" ? (
                    <button
                      className="catalog-text-button"
                      onClick={() => onSelectProgress(job)}
                      type="button"
                    >
                      View details
                    </button>
                  ) : null}
                  {downloadable ? (
                    <button
                      className="catalog-text-button"
                      onClick={() => void download(job)}
                      type="button"
                    >
                      Download CSV
                    </button>
                  ) : null}
                  {job.status === "FAILED" ? (
                    <button
                      className="catalog-text-button"
                      disabled={retryingId === job.id}
                      onClick={() => void retry(job)}
                      type="button"
                    >
                      {retryingId === job.id ? "Retrying…" : "Retry"}
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      <SalesOrderExportProgressDialog
        job={focusedJob}
        onClose={onCloseProgress}
        onRetried={onProgressRetry}
        onUpdated={onProgressUpdate}
      />
    </section>
  );
}

export function SalesOrderExportProgressDialog({
  job,
  onClose,
  onUpdated,
  onRetried,
}: {
  job: SalesOrderExportJob | null;
  onClose: () => void;
  onUpdated: (job: SalesOrderExportJob) => void;
  onRetried: () => void;
}) {
  const { authenticatedRequest, authenticatedDownload } = useSession();
  const [retrying, setRetrying] = useState(false);
  const [actionError, setActionError] = useState("");
  const currentJob = job;
  if (!currentJob) return null;
  const exportId = currentJob.id;

  const progress = progressValue(currentJob);
  const active =
    currentJob.status === "PENDING" || currentJob.status === "PROCESSING";
  const completed = currentJob.status === "COMPLETED";

  async function retry() {
    setRetrying(true);
    setActionError("");
    try {
      const next = await authenticatedRequest<SalesOrderExportJob>(
        `${exportsEndpoint}/${exportId}/retry`,
        {},
        "POST",
      );
      onUpdated(next);
      onRetried();
    } catch (cause) {
      setActionError(errorText(cause, "Could not retry this export."));
    } finally {
      setRetrying(false);
    }
  }

  async function download() {
    setActionError("");
    try {
      const blob = await authenticatedDownload(
        `${exportsEndpoint}/${exportId}/download`,
      );
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `sales-orders-${exportId}.csv`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (cause) {
      setActionError(errorText(cause, "Could not download this export."));
    }
  }

  return (
    <Drawer
      open
      title="Sales order export progress"
      description="Progress is saved with this export and continues if you close this panel."
      onClose={onClose}
    >
      <div className="sales-export-progress-dialog" aria-live="polite">
        <div className="sales-export-progress-title-row">
          <div>
            <p className="eyebrow">EXPORT JOB</p>
            <code>{currentJob.id}</code>
          </div>
          {completed ? (
            <span className="sales-export-success-icon" aria-label="Success">
              ✓
            </span>
          ) : null}
        </div>
        <ExportStatus status={currentJob.status} />
        <p className="sales-export-stage-message">
          {progressStageMessage(currentJob)}
        </p>
        <div
          className={`sales-export-progress-track${completed ? " is-complete" : ""}${currentJob.status === "FAILED" ? " is-failed" : ""}`}
          role="progressbar"
          aria-label="Sales order export progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <span
            className="sales-export-progress-fill"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="sales-export-progress-percent">
          {progress.toFixed(1)}%
        </div>
        <dl className="sales-export-progress-stats">
          <div>
            <dt>Processed records</dt>
            <dd>{currentJob.processed_records.toLocaleString()}</dd>
          </div>
          <div>
            <dt>Expected records</dt>
            <dd>
              {currentJob.total_record_count === null
                ? currentJob.progress_stage === "COUNTING"
                  ? "Counting…"
                  : "Not counted yet"
                : currentJob.total_record_count.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt>Completed batches</dt>
            <dd>
              {currentJob.completed_batch_count.toLocaleString()} /{" "}
              {currentJob.expected_batch_count?.toLocaleString() ?? "—"}
            </dd>
          </div>
          <div>
            <dt>Elapsed time</dt>
            <dd>{displayElapsed(currentJob.elapsed_ms)}</dd>
          </div>
          {completed ? (
            <div>
              <dt>Generated file</dt>
              <dd>{displayFileSize(currentJob.file_size_bytes)}</dd>
            </div>
          ) : null}
        </dl>
        {currentJob.processed_records > (currentJob.total_record_count ?? 0) &&
        active ? (
          <p className="sales-export-count-warning" role="status">
            The order count changed during export. Progress remains below 100%
            until the CSV is finalized.
          </p>
        ) : null}
        {completed && currentJob.record_count_changed ? (
          <p className="sales-export-count-warning" role="status">
            The order set changed during export. The initial count was{" "}
            {currentJob.total_record_count?.toLocaleString()} and the CSV
            contains {currentJob.processed_records.toLocaleString()} records.
          </p>
        ) : null}
        {currentJob.status === "FAILED" && currentJob.last_error ? (
          <p className="report-export-feedback error" role="alert">
            {currentJob.last_error}
          </p>
        ) : null}
        {actionError ? (
          <p className="report-export-feedback error" role="alert">
            {actionError}
          </p>
        ) : null}
        {currentJob.status === "EXPIRED" ? (
          <p className="report-export-feedback" role="status">
            This private file is no longer available. Start a new export to
            generate another copy.
          </p>
        ) : null}
        <div className="ui-drawer-actions">
          {completed ? (
            <button
              className="button button-primary"
              onClick={() => void download()}
              type="button"
            >
              Download CSV
            </button>
          ) : null}
          {currentJob.status === "FAILED" ? (
            <button
              className="button button-primary"
              disabled={retrying}
              onClick={() => void retry()}
              type="button"
            >
              {retrying ? "Retrying…" : "Retry export"}
            </button>
          ) : null}
        </div>
      </div>
    </Drawer>
  );
}
