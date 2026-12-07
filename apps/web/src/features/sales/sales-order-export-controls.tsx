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
type ExportJob = {
  id: string;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED" | "EXPIRED";
  batch_size: number;
  row_count: number | null;
  file_size_bytes: string | null;
  last_error: string | null;
  requested_at: string;
  started_at: string | null;
  completed_at: string | null;
  expires_at: string | null;
};
type ExportHistory = { data: ExportJob[]; total: number };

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

function ExportStatus({ status }: { status: ExportJob["status"] }) {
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
  onQueued: () => void;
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
      await authenticatedRequest<ExportJob>(exportsEndpoint, payload, "POST", {
        "Idempotency-Key": idempotency.current.key,
      });
      idempotency.current = null;
      setOpen(false);
      onQueued();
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

export function SalesOrderExportHistory({
  refreshKey = 0,
}: {
  refreshKey?: number;
}) {
  const { organization, authenticatedRequest, authenticatedDownload } =
    useSession();
  const [jobs, setJobs] = useState<ExportJob[]>([]);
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
          authenticatedRequest<ExportJob>(`${exportsEndpoint}/${id}`),
        ),
      );
      if (cancelled) return;
      const updates = new Map<string, ExportJob>();
      for (const result of results)
        if (result.status === "fulfilled")
          updates.set(result.value.id, result.value);
      if (updates.size)
        setJobs((current) => current.map((job) => updates.get(job.id) ?? job));
      if (results.some((result) => result.status === "rejected"))
        setError("Could not refresh one or more export statuses.");
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJobKey, authenticatedRequest, organization]);

  async function download(job: ExportJob) {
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

  async function retry(job: ExportJob) {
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
            const expired = job.status === "EXPIRED";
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
                        {job.status === "PENDING"
                          ? "Waiting for a worker to start this export."
                          : "Export is running. Status refreshes automatically."}
                        {job.row_count !== null
                          ? ` ${job.row_count.toLocaleString()} rows exported so far.`
                          : ""}
                      </span>
                      <span
                        aria-label="Export progress is indeterminate"
                        className="sales-export-indeterminate"
                        role="progressbar"
                      >
                        <span />
                      </span>
                    </>
                  ) : null}
                </div>
                <ExportStatus status={expired ? "EXPIRED" : job.status} />
                <div className="sales-export-history-actions">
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
    </section>
  );
}
