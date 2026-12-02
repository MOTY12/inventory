import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import {
  contentSecurityPolicy,
  resolveCspMode,
} from "./content-security-policy";

export function proxy(request: NextRequest) {
  const mode = resolveCspMode(process.env.CSP_MODE, process.env.NODE_ENV);
  if (mode === "off") return NextResponse.next();

  // Replace any inbound values; a client cannot choose its nonce or policy.
  const nonce = randomBytes(18).toString("base64");
  const policy = contentSecurityPolicy(nonce, process.env.NEXT_PUBLIC_API_URL);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  // Next reads this request header to nonce framework-generated inline scripts.
  requestHeaders.set("Content-Security-Policy", policy);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set(
    mode === "enforce"
      ? "Content-Security-Policy"
      : "Content-Security-Policy-Report-Only",
    policy,
  );
  // The HTML contains a per-request nonce and must not be replayed from a cache.
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/((?!api/v1|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
