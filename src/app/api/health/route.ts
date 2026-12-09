import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { getRepository } from "@/lib/storage/repository";

export async function GET() {
  const env = getEnv();
  const repo = getRepository();
  try {
    const repoCheck = await repo.client.verifyPrivateRepository();
    const checkpoint = await repo.getWorkerCheckpoint().catch(() => null);
    const rateLimit = repo.client.getRateLimitStatus();

    return NextResponse.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      storage: {
        owner: repoCheck.owner,
        repo: repoCheck.repo,
        private: repoCheck.private,
        rateLimitRemaining: rateLimit.remaining,
        rateLimitResetAt: rateLimit.resetAtIso,
      },
      worker: checkpoint ?? { status: "unknown", note: "No worker checkpoint recorded yet" },
      defaults: {
        timezone: env.DEFAULT_TIMEZONE,
        dailyReminder: env.DEFAULT_DAILY_REMINDER,
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: "degraded",
        error: err instanceof Error ? err.message : "Storage check failed",
      },
      { status: 503 }
    );
  }
}
