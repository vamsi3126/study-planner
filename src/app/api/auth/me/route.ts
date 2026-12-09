import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api/http";
import { getAuthenticatedContext } from "@/lib/auth/session";

export async function GET() {
  try {
    const ctx = await getAuthenticatedContext();
    if (!ctx) {
      return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    }
    return NextResponse.json({ user: ctx.profile });
  } catch (err) {
    return handleApiError(err);
  }
}
