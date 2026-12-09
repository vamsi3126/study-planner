import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getEnv } from "@/lib/env";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { generateSecureToken, hashOpaqueToken } from "@/lib/crypto/encryption";
import { createEmailProvider } from "@/lib/email/provider";
import { renderPasswordResetEmail } from "@/lib/email/templates";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

const ForgotSchema = z.object({
  email: z.string().trim().email(),
});

const GENERIC_MESSAGE =
  "If an account exists for that email address, password reset instructions have been sent.";

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  const ip = getClientIp(req);
  const rl = checkRateLimit(`forgot-pw:${ip}`, 5, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many password reset requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const body = await req.json();
    const { email } = ForgotSchema.parse(body);
    const env = getEnv();
    const repo = getRepository();

    const userId = await repo.findUserIdByEmail(email);
    if (userId) {
      const profile = await repo.getUserProfile(userId);
      if (profile) {
        const token = generateSecureToken(24);
        const tokenHash = hashOpaqueToken(token);
        const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();

        await repo.updateUserAuth(userId, (curr) => ({
          ...curr,
          passwordResetTokenHash: tokenHash,
          passwordResetExpiresAt: expiresAt,
        }));

        const resetUrl = `${env.APP_URL}/reset-password?uid=${encodeURIComponent(userId)}&token=${encodeURIComponent(token)}`;
        const rendered = renderPasswordResetEmail({
          userName: profile.name,
          resetUrl,
        });

        await createEmailProvider(env).send({
          to: profile.email,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          idempotencyKey: `pwreset:${userId}:${tokenHash.slice(0, 12)}`,
        });

        await repo.appendAuditLog(userId, "user.password_reset_requested", {});
      }
    }

    // Always return identical response to protect against account enumeration
    return NextResponse.json({ ok: true, message: GENERIC_MESSAGE });
  } catch (err) {
    return handleApiError(err);
  }
}
