import { NextResponse, type NextRequest } from "next/server";
import { handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { parseDateToIso } from "@/lib/parser/normalize";
import { getRepository } from "@/lib/storage/repository";

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuthenticatedContext();
    const repo = getRepository();
    const statusFilter = req.nextUrl.searchParams.get("status")?.trim();
    const rawDate = req.nextUrl.searchParams.get("date")?.trim();
    const dateFilter = rawDate ? parseDateToIso(rawDate) || rawDate : "";

    let notifications = await repo.listUserNotifications(ctx.userId);
    if (statusFilter && statusFilter !== "all") {
      notifications = notifications.filter((n) => n.status === statusFilter);
    }
    if (dateFilter) {
      notifications = notifications.filter((n) => n.date === dateFilter);
    }

    return NextResponse.json({ notifications });
  } catch (err) {
    return handleApiError(err);
  }
}
