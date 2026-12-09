import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getRepository } from "@/lib/storage/repository";

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const body = await req.json();
    const { currentPassword, newPassword } = ChangePasswordSchema.parse(body);

    const repo = getRepository();
    const authRes = await repo.getUserAuth(ctx.userId);
    if (!authRes) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    const valid = await verifyPassword(authRes.auth.passwordHash, currentPassword);
    if (!valid) {
      return NextResponse.json({ error: "Current password is incorrect" }, { status: 400 });
    }

    const nextHash = await hashPassword(newPassword);
    await repo.updateUserAuth(ctx.userId, (curr) => ({
      ...curr,
      passwordHash: nextHash,
      // Keep only the current session active
      activeSessions: curr.activeSessions.filter((s) => s.sessionId === ctx.sessionId),
    }));

    await repo.appendAuditLog(ctx.userId, "user.password_changed", {});
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
