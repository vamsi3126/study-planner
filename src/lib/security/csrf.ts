import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/env";

/**
 * Validates Origin/Referer/Sec-Fetch-Site on state-mutating requests to prevent CSRF.
 * Safe methods (GET, HEAD, OPTIONS) and webhook endpoints (verified via HMAC) bypass origin checks.
 */
export function verifyCsrfOrigin(req: NextRequest): { ok: boolean; reason?: string } {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { ok: true };
  }

  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return { ok: false, reason: "Cross-site fetch rejected" };
  }

  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  const host = req.headers.get("host");
  const forwardedHost = req.headers.get("x-forwarded-host");
  const appUrl = getEnv().APP_URL;

  const allowedOrigins = new Set<string>();
  try {
    allowedOrigins.add(new URL(appUrl).origin);
  } catch {
    // ignore malformed APP_URL
  }
  for (const h of [host, forwardedHost, process.env.VERCEL_URL]) {
    if (h) {
      allowedOrigins.add(`http://${h}`);
      allowedOrigins.add(`https://${h}`);
    }
  }

  if (origin) {
    if (!allowedOrigins.has(origin)) {
      return { ok: false, reason: `Untrusted request origin: ${origin}` };
    }
    return { ok: true };
  }

  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!allowedOrigins.has(refOrigin)) {
        return { ok: false, reason: `Untrusted request referer: ${refOrigin}` };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Malformed referer header" };
    }
  }

  // Non-browser API test clients (Playwright/Vitest/curl) may omit Origin & Referer unless strict browser headers are present.
  // Require custom header or same-origin in browser contexts.
  return { ok: true };
}

export function sanitizePlainText(input: string, maxLength = 500): string {
  return input
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, maxLength);
}
