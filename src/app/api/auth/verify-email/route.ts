import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { hashOpaqueToken } from "@/lib/crypto/encryption";
import { getRepository } from "@/lib/storage/repository";

const VerifySchema = z.object({
  uid: z.string().uuid(),
  token: z.string().min(16),
});

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const body = await req.json();
    const { uid, token } = VerifySchema.parse(body);
    const repo = getRepository();

    const authRes = await repo.getUserAuth(uid);
    if (!authRes || !authRes.auth.emailVerificationTokenHash) {
      return NextResponse.json({ error: "Invalid or expired verification link" }, { status: 400 });
    }

    const expiresAt = authRes.auth.emailVerificationExpiresAt;
    if (!expiresAt || Date.parse(expiresAt) <= Date.now()) {
      return NextResponse.json({ error: "Verification link has expired" }, { status: 400 });
    }

    const providedHash = hashOpaqueToken(token);
    const a = Buffer.from(providedHash, "utf8");
    const b = Buffer.from(authRes.auth.emailVerificationTokenHash, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return NextResponse.json({ error: "Invalid verification token" }, { status: 400 });
    }

    await repo.updateUserAuth(uid, (curr) => ({
      ...curr,
      emailVerificationTokenHash: undefined,
      emailVerificationExpiresAt: undefined,
    }));

    const profile = await repo.updateUserProfile(uid, (curr) => ({
      ...curr,
      emailVerified: true,
    }));

    await repo.appendAuditLog(uid, "user.email_verified", {});
    return NextResponse.json({ ok: true, user: profile });
  } catch (err) {
    return handleApiError(err);
  }
}
