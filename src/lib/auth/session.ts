import { cookies } from "next/headers";
import { getEnv } from "@/lib/env";
import { getRepository } from "@/lib/storage/repository";
import type { UserProfile } from "@/types/domain";
import {
  createSignedSessionValue,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  verifySignedSessionValue,
} from "./session-token";

export {
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  createSignedSessionValue,
  verifySignedSessionValue,
};

export async function setSessionCookie(userId: string, sessionId: string): Promise<void> {
  const env = getEnv();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const value = createSignedSessionValue({ userId, sessionId, exp }, env.SESSION_SECRET);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    secure:
      env.NODE_ENV === "production" &&
      (env.APP_URL.startsWith("https://") || Boolean(process.env.VERCEL)),
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

export interface AuthenticatedContext {
  userId: string;
  sessionId: string;
  profile: UserProfile;
}

export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!raw) return null;

  const payload = verifySignedSessionValue(raw);
  if (!payload) return null;

  const repo = getRepository();
  try {
    const authRes = await repo.getUserAuth(payload.userId);
    if (!authRes || authRes.auth.deletedAt) return null;

    const nowIso = new Date().toISOString();
    const active = authRes.auth.activeSessions.find(
      (s) => s.sessionId === payload.sessionId && s.expiresAt > nowIso
    );
    if (!active) return null;

    const profile = await repo.getUserProfile(payload.userId);
    if (!profile) return null;

    return {
      userId: payload.userId,
      sessionId: payload.sessionId,
      profile,
    };
  } catch {
    return null;
  }
}

export class UnauthorizedError extends Error {
  constructor(message = "Authentication required") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export async function requireAuthenticatedContext(): Promise<AuthenticatedContext> {
  const ctx = await getAuthenticatedContext();
  if (!ctx) {
    throw new UnauthorizedError();
  }
  return ctx;
}
