import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { createEmailProvider } from "@/lib/email/provider";
import { renderTestEmail } from "@/lib/email/templates";
import { checkRateLimit } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    if (!ctx.profile.emailVerified) {
      return NextResponse.json(
        { error: "Please verify your email address before sending test reminders." },
        { status: 400 }
      );
    }

    const rl = checkRateLimit(`test-email:${ctx.userId}`, 3, 15 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Test email rate limit reached. Try again in a few minutes." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const env = getEnv();
    const rendered = renderTestEmail({
      userName: ctx.profile.name,
      timezone: ctx.profile.timezone,
      appUrl: env.APP_URL,
    });

    const idempotencyKey = `test:${ctx.userId}:${crypto.randomUUID()}`;
    const outcome = await createEmailProvider(env).send({
      to: ctx.profile.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey,
    });

    const repo = getRepository();
    await repo.appendEmailLog({
      jobId: idempotencyKey,
      userId: ctx.userId,
      notificationType: "test_email",
      subject: rendered.subject,
      status: outcome.status,
      provider: outcome.provider,
      providerMessageId: outcome.status === "provider_accepted" ? outcome.messageId : undefined,
      error: outcome.status !== "provider_accepted" ? outcome.error : undefined,
    });

    if (outcome.status !== "provider_accepted") {
      return NextResponse.json(
        {
          error: outcome.error,
          status: outcome.status,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      status: outcome.status,
      messageId: outcome.messageId,
      provider: outcome.provider,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
