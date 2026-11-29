export type CspMode = "off" | "report-only" | "enforce";

export function resolveCspMode(
  configured: string | undefined,
  nodeEnv: string | undefined,
): CspMode {
  const mode = configured ?? (nodeEnv === "production" ? "report-only" : "off");
  if (mode !== "off" && mode !== "report-only" && mode !== "enforce") {
    throw new Error("CSP_MODE must be off, report-only, or enforce");
  }
  if (nodeEnv === "production" && mode === "off") {
    throw new Error("CSP_MODE=off is not permitted in production");
  }
  return mode;
}

export function contentSecurityPolicy(nonce: string, apiUrl?: string): string {
  if (!/^[A-Za-z0-9+/_=-]{16,128}$/.test(nonce)) {
    throw new Error("CSP nonce is malformed");
  }
  const connectSources = ["'self'"];
  if (apiUrl) {
    try {
      const apiOrigin = new URL(apiUrl).origin;
      if (!connectSources.includes(apiOrigin)) connectSources.push(apiOrigin);
    } catch {
      // Relative API paths use the same-origin Next.js rewrite.
    }
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    `connect-src ${connectSources.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
  ].join("; ");
}
