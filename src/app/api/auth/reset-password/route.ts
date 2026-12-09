import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { hashPassword } from "@/lib/auth/password";
import { clearSessionCookie } from "@/lib/auth/session";
import { hashOpaqueToken } from "@/lib/crypto/encryption";
import { getRepository } from "@/lib/storage/repository";

const ResetSchema = z.object({
  uid: z.string().uuid(),
  token: z.string().min(16),
  newPassword: z.string().min(8).max(128),
});

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const body = await req.json();
    const { uid, token, newPassword } = ResetSchema.parse(body);
    const repo = getRepository();

    const authRes = await repo.getUserAuth(uid);
    if (!authRes || !authRes.auth.passwordResetTokenHash) {
      return NextResponse.json({ error: "Invalid or expired reset link" }, { status: 400 });
    }

    const expiresAt = authRes.auth.passwordResetExpiresAt;
    if (!expiresAt || Date.parse(expiresAt) <= Date.now()) {
      return NextResponse.json({ error: "Reset link has expired" }, { status: 400 });
    }

    const providedHash = hashOpaqueToken(token);
    const a = Buffer.from(providedHash, "utf8");
    const b = Buffer.from(authRes.auth.passwordResetTokenHash, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "Invalid reset token" }, { status: 400 });
    }

    const newHash = await hashPassword(newPassword);
    await repo.updateUserAuth(uid, (curr) => ({
      ...curr,
      passwordHash: newHash,
      passwordResetTokenHash: undefined,
      passwordResetExpiresAt: undefined,
      activeSessions: [], // Revoke all sessions on password reset
      failedLoginAttempts: 0,
      lockedUntil: undefined,
    }));

    await clearSessionCookie();
    await repo.appendAuditLog(uid, "user.password_reset_completed", {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
