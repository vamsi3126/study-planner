import { NextResponse, type NextRequest } from "next/server";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { extractStudyPlanFromBuffer, MAX_UPLOAD_BYTES } from "@/lib/parser";
import { checkRateLimit } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const rl = checkRateLimit(`upload:${ctx.userId}`, 20, 15 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Upload rate limit exceeded. Try again shortly." },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
      );
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please attach a PDF, XLSX, or CSV file." }, { status: 400 });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "File exceeds the 10 MB limit." }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const repo = getRepository();
    const existingSessions = await repo.listUserSessions(ctx.userId);
    const extraction = await extractStudyPlanFromBuffer(file.name, buffer, existingSessions);

    return NextResponse.json({ extraction });
  } catch (err) {
    if (err instanceof Error) {
      const msg = err.message;
      if (
        msg.includes("file signature") ||
        msg.includes("empty") ||
        msg.includes("maximum upload size") ||
        msg.includes("PasswordException") ||
        msg.includes("InvalidPDF")
      ) {
        return NextResponse.json({ error: msg }, { status: 400 });
      }
      console.error("[Upload Parse Error]", err);
      return NextResponse.json(
        { error: `Failed to parse uploaded file: ${msg}` },
        { status: 422 }
      );
    }
    return handleApiError(err);
  }
}
