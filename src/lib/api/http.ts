import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { UnauthorizedError } from "@/lib/auth/session";
import { verifyCsrfOrigin } from "@/lib/security/csrf";
import {
  StorageConflictError,
  StorageError,
  StorageNotFoundError,
  StorageRateLimitError,
  StorageSecurityError,
} from "@/lib/storage/errors";

export function assertCsrf(req: NextRequest): NextResponse | null {
  const check = verifyCsrfOrigin(req);
  if (!check.ok) {
    return NextResponse.json(
      { error: check.reason ?? "CSRF validation failed" },
      { status: 403 }
    );
  }
  return null;
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError) {
    return NextResponse.json({ error: err.message }, { status: 401 });
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: "Validation failed",
        details: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }
  if (err instanceof StorageConflictError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 409 });
  }
  if (err instanceof StorageNotFoundError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 404 });
  }
  if (err instanceof StorageRateLimitError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 429 });
  }
  if (err instanceof StorageSecurityError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: 503 });
  }
  if (err instanceof StorageError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status ?? 500 });
  }

  console.error("[API Error]", err);
  const message =
    err instanceof Error && err.message && err.message.length < 200
      ? err.message
      : "Internal server error";
  return NextResponse.json({ error: message }, { status: 500 });
}
