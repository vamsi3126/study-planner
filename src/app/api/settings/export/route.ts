import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getRepository } from "@/lib/storage/repository";

export async function GET() {
  try {
    const ctx = await requireAuthenticatedContext();
    const repo = getRepository();
    const [plans, sessions, notifications] = await Promise.all([
      repo.listUserStudyPlans(ctx.userId),
      repo.listUserSessions(ctx.userId),
      repo.listUserNotifications(ctx.userId),
    ]);

    const exportPayload = {
      exportedAt: new Date().toISOString(),
      profile: ctx.profile,
      studyPlans: plans,
      sessions,
      notifications,
    };

    return new NextResponse(JSON.stringify(exportPayload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="studygo-export-${ctx.userId.slice(0, 8)}.json"`,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
