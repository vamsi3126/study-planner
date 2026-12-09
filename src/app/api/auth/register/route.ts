import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { hashPassword } from "@/lib/auth/password";
import { SESSION_TTL_SECONDS, setSessionCookie } from "@/lib/auth/session";
import { generateSecureToken, hashOpaqueToken } from "@/lib/crypto/encryption";
import { createEmailProvider } from "@/lib/email/provider";
import { renderVerificationEmail } from "@/lib/email/templates";
import { isValidIanaTimezone } from "@/lib/notifications/scheduler";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

const RegisterSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().trim().email("Valid email address is required").max(200),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128),
  timezone: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  const ip = getClientIp(req);
  const rl = checkRateLimit(`register:${ip}`, 10, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many registration attempts. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const body = await req.json();
    const parsed = RegisterSchema.parse(body);
    const env = getEnv();
    const timezone =
      parsed.timezone && isValidIanaTimezone(parsed.timezone)
        ? parsed.timezone
        : env.DEFAULT_TIMEZONE;

    const repo = getRepository();
    const userId = crypto.randomUUID();
    const passwordHash = await hashPassword(parsed.password);
    const verificationToken = generateSecureToken(24);
    const verificationTokenHash = hashOpaqueToken(verificationToken);
    const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();

    const { profile } = await repo.createUser({
      userId,
      name: parsed.name,
      email: parsed.email,
      passwordHash,
      timezone,
      morningReminderTime: env.DEFAULT_DAILY_REMINDER,
      verificationTokenHash,
      verificationExpiresAt,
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

    // Send verification email (do not fail registration if local SMTP isn't up yet; user can resend)
    const verifyUrl = `${env.APP_URL}/verify-email?uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(verificationToken)}`;
    const rendered = renderVerificationEmail({
      userName: profile.name,
      verifyUrl,
    });
    const emailProvider = createEmailProvider(env);
    const emailResult = await emailProvider.send({
      to: profile.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `verify:${userId}:${verificationTokenHash.slice(0, 12)}`,
    });

    return NextResponse.json(
      {
        user: profile,
        verificationEmailSent: emailResult.status === "provider_accepted",
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
