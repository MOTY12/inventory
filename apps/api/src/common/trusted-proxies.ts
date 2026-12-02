import { isIP } from "node:net";

/**
 * Returns Express's explicit trust-proxy allowlist. Forwarded headers are
 * ignored by default; operators must list the exact proxy addresses/CIDRs.
 */
export function trustedProxySetting(
  configured: string | undefined,
): false | string[] {
  if (!configured?.trim()) return false;

  const entries = configured.split(",").map((entry) => entry.trim());
  if (entries.some((entry) => !entry)) {
    throw new Error("API_TRUSTED_PROXIES contains an empty entry");
  }
  for (const entry of entries) {
    const [address, prefix, ...extra] = entry.split("/");
    const version = address ? isIP(address) : 0;
    if (!version || extra.length > 0) {
      throw new Error("API_TRUSTED_PROXIES must contain IP addresses or CIDRs");
    }
    if (prefix !== undefined) {
      const bits = Number(prefix);
      if (
        !/^\d+$/.test(prefix) ||
        bits < 0 ||
        bits > (version === 4 ? 32 : 128)
      ) {
        throw new Error("API_TRUSTED_PROXIES contains an invalid CIDR prefix");
      }
    }
  }
  return entries;
}
