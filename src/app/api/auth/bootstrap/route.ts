import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { hashPassword } from "@/lib/auth/password";
import {
  getAuthenticatedContext,
  SESSION_TTL_SECONDS,
  setSessionCookie,
} from "@/lib/auth/session";
import { generateSecureToken, hashOpaqueToken } from "@/lib/crypto/encryption";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const existing = await getAuthenticatedContext();
    if (existing) {
      return NextResponse.json({ user: existing.profile, isNew: false });
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`bootstrap:${ip}`, 30, 15 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many workspace requests. Please try again shortly." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const env = getEnv();
    const repo = getRepository();
    const userId = crypto.randomUUID();
    const placeholderEmail = `workspace-${userId.slice(0, 8)}@pending.studygo.local`;
    const randomPassword = generateSecureToken(24);
    const passwordHash = await hashPassword(randomPassword);
    const verificationTokenHash = hashOpaqueToken(generateSecureToken(24));

    const { profile } = await repo.createUser({
      userId,
      name: "Student",
      email: placeholderEmail,
      passwordHash,
      timezone: env.DEFAULT_TIMEZONE,
      morningReminderTime: env.DEFAULT_DAILY_REMINDER,
      verificationTokenHash,
      verificationExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
    });

    const sessionId = crypto.randomUUID();
    const now = Date.now();
    await repo.updateUserAuth(userId, (auth) => ({
      ...auth,
      activeSessions: [
        ...auth.activeSessions,
        {
          sessionId,
          createdAt: new Date(now).toISOString(),
          expiresAt: new Date(now + SESSION_TTL_SECONDS * 1000).toISOString(),
        },
      ],
    }));

    await setSessionCookie(userId, sessionId);
    return NextResponse.json({ user: profile, isNew: true }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
