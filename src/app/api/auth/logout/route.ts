import { NextResponse, type NextRequest } from "next/server";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { clearSessionCookie, getAuthenticatedContext } from "@/lib/auth/session";
import { getRepository } from "@/lib/storage/repository";

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await getAuthenticatedContext();
    if (ctx) {
      const repo = getRepository();
      await repo.updateUserAuth(ctx.userId, (curr) => ({
        ...curr,
        activeSessions: curr.activeSessions.filter((s) => s.sessionId !== ctx.sessionId),
      }));
      await repo.appendAuditLog(ctx.userId, "user.logout", {});
    }
    await clearSessionCookie();
    return NextResponse.json({ ok: true });
  } catch (err) {
    await clearSessionCookie();
    return handleApiError(err);
  }
}
