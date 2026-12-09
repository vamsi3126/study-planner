import crypto from "crypto";
import { getEnv } from "@/lib/env";
import { deriveKeyBytes } from "@/lib/crypto/encryption";

export const SESSION_COOKIE_NAME = "studygo_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionCookiePayload {
  userId: string;
  sessionId: string;
  exp: number;
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac("sha256", deriveKeyBytes(secret))
    .update(encodedPayload, "utf8")
    .digest("base64url");
}

export function createSignedSessionValue(payload: SessionCookiePayload, secret?: string): string {
  const s = secret ?? getEnv().SESSION_SECRET;
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = signPayload(encoded, s);
  return `${encoded}.${sig}`;
}

export function verifySignedSessionValue(
  cookieValue: string,
  secret?: string
): SessionCookiePayload | null {
  const s = secret ?? getEnv().SESSION_SECRET;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expected = signPayload(encoded, s);
  const sigBuf = Buffer.from(sig, "utf8");
  const expBuf = Buffer.from(expected, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as SessionCookiePayload;
    if (!parsed.userId || !parsed.sessionId || !parsed.exp) return null;
    if (parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}
