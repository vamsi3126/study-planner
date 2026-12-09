import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { generateSecureToken, hashOpaqueToken } from "@/lib/crypto/encryption";
import { createEmailProvider } from "@/lib/email/provider";
import { renderVerificationEmail } from "@/lib/email/templates";
import { checkRateLimit } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    if (ctx.profile.emailVerified) {
      return NextResponse.json({ ok: true, alreadyVerified: true });
    }

    const rl = checkRateLimit(`resend-verify:${ctx.userId}`, 3, 15 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Please wait before requesting another verification email." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const env = getEnv();
    const repo = getRepository();
    const token = generateSecureToken(24);
    const tokenHash = hashOpaqueToken(token);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60_000).toISOString();

    await repo.updateUserAuth(ctx.userId, (curr) => ({
      ...curr,
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: expiresAt,
    }));

    const verifyUrl = `${env.APP_URL}/verify-email?uid=${encodeURIComponent(ctx.userId)}&token=${encodeURIComponent(token)}`;
    const rendered = renderVerificationEmail({
      userName: ctx.profile.name,
      verifyUrl,
    });

    const outcome = await createEmailProvider(env).send({
      to: ctx.profile.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: `verify:${ctx.userId}:${tokenHash.slice(0, 12)}`,
    });

    if (outcome.status === "failed") {
      return NextResponse.json(
        { error: `Failed to send verification email: ${outcome.error}` },
        { status: 502 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
