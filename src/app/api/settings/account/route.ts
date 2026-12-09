import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { verifyPassword } from "@/lib/auth/password";
import { clearSessionCookie, requireAuthenticatedContext } from "@/lib/auth/session";
import { getRepository } from "@/lib/storage/repository";

const DeleteAccountSchema = z.object({
  password: z.string().min(1),
  confirmation: z.literal("DELETE"),
});

export async function DELETE(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const body = await req.json();
    const { password } = DeleteAccountSchema.parse(body);

    const repo = getRepository();
    const authRes = await repo.getUserAuth(ctx.userId);
    if (!authRes) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    const valid = await verifyPassword(authRes.auth.passwordHash, password);
    if (!valid) {
      return NextResponse.json({ error: "Incorrect password" }, { status: 401 });
    }

    await repo.deleteUserAccount(ctx.userId);
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
