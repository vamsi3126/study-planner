import { NextResponse, type NextRequest } from "next/server";
import { getEnv } from "@/lib/env";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { createEmailProvider } from "@/lib/email/provider";
import { processSingleJob } from "@/lib/notifications/worker-engine";
import { checkRateLimit } from "@/lib/security/rate-limiter";
import { getRepository } from "@/lib/storage/repository";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ jobId: string }> }
) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const { jobId } = await context.params;

    const rl = checkRateLimit(`retry-job:${ctx.userId}`, 10, 15 * 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Too many manual retries. Please wait a few minutes." },
        { status: 429 }
      );
    }

    const repo = getRepository();
    const loaded = await repo.getSchedulerJob(jobId);
    if (!loaded || loaded.job.userId !== ctx.userId) {
      return NextResponse.json({ error: "Notification job not found" }, { status: 404 });
    }

    // Only confirmed `failed` jobs may be retried safely; never retry uncertain or accepted jobs
    if (loaded.job.status !== "failed") {
      return NextResponse.json(
        { error: `Only confirmed failed jobs can be manually retried (current status: ${loaded.job.status}).` },
        { status: 400 }
      );
    }

    const nowMs = Date.now();
    await repo.updateSchedulerJob(jobId, (curr) => ({
      ...curr,
      retryCount: 0,
      nextRetryAtUtc: new Date(nowMs).toISOString(),
    }));

    const env = getEnv();
    const outcome = await processSingleJob(
      repo,
      createEmailProvider(env),
      jobId,
      `manual-retry-${ctx.userId.slice(0, 8)}`,
      env,
      nowMs
    );

    const updated = await repo.getSchedulerJob(jobId);
    return NextResponse.json({
      ok: true,
      outcome,
      job: updated?.job,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
