import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { verifyPassword } from "@/lib/auth/password";
import { SESSION_TTL_SECONDS, setSessionCookie } from "@/lib/auth/session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  const ip = getClientIp(req);
  const rl = checkRateLimit(`login:${ip}`, 20, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many login attempts. Please wait before trying again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const body = await req.json();
    const { email, password } = LoginSchema.parse(body);
    const repo = getRepository();

    const userId = await repo.findUserIdByEmail(email);
    if (!userId) {
      await verifyPassword(null, password);
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    const authRes = await repo.getUserAuth(userId);
    if (!authRes || authRes.auth.deletedAt) {
      await verifyPassword(null, password);
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    const nowMs = Date.now();
    if (authRes.auth.lockedUntil && Date.parse(authRes.auth.lockedUntil) > nowMs) {
      return NextResponse.json(
        { error: "Account temporarily locked due to repeated failed attempts. Try again later." },
        { status: 429 }
      );
    }

    const valid = await verifyPassword(authRes.auth.passwordHash, password);
    if (!valid) {
      await repo.updateUserAuth(userId, (curr) => {
        const nextAttempts = curr.failedLoginAttempts + 1;
        return {
          ...curr,
          failedLoginAttempts: nextAttempts,
          lockedUntil:
            nextAttempts >= 5 ? new Date(nowMs + 15 * 60_000).toISOString() : undefined,
        };
      });
      return NextResponse.json({ error: "Invalid email or password" }, { status: 401 });
    }

    const sessionId = crypto.randomUUID();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + SESSION_TTL_SECONDS * 1000).toISOString();

    await repo.updateUserAuth(userId, (curr) => ({
      ...curr,
      failedLoginAttempts: 0,
      lockedUntil: undefined,
      activeSessions: [
        ...curr.activeSessions.filter((s) => s.expiresAt > nowIso).slice(-9),
        {
          sessionId,
          createdAt: nowIso,
          expiresAt: expiresIso,
        },
      ],
    }));

    const profile = await repo.getUserProfile(userId);
    await setSessionCookie(userId, sessionId);
    await repo.appendAuditLog(userId, "user.login", {});

    return NextResponse.json({ user: profile });
  } catch (err) {
    return handleApiError(err);
  }
}
