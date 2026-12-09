import { getEnv, type AppEnv } from "@/lib/env";
import type { EmailProvider } from "@/lib/email/provider";
import { renderDailyMorningEmail, renderSubjectReminderEmail } from "@/lib/email/templates";
import type { StudyGoRepository } from "@/lib/storage/repository";
import type { WorkerCheckpoint } from "@/types/domain";

export interface WorkerCycleStats {
  checked: number;
  claimed: number;
  sent: number;
  retried: number;
  missed: number;
  cancelled: number;
  uncertain: number;
  skippedLeaseContention: number;
}

const MAX_RETRIES = 3;

export function computeNextRetryIso(retryCount: number, nowMs: number): string {
  // Exponential backoff: 1 min, 4 min, 15 min
  const delaysMinutes = [1, 4, 15];
  const mins = delaysMinutes[Math.min(retryCount - 1, delaysMinutes.length - 1)] ?? 15;
  return new Date(nowMs + mins * 60_000).toISOString();
}

export async function processSingleJob(
  repo: StudyGoRepository,
  emailProvider: EmailProvider,
  jobId: string,
  workerId: string,
  env: AppEnv,
  nowMs = Date.now()
): Promise<keyof Omit<WorkerCycleStats, "checked" | "claimed"> | "skippedLeaseContention" | "noop"> {
  const lease = await repo.tryAcquireJobLease(jobId, workerId, env.WORKER_LEASE_SECONDS);
  if (!lease) {
    return "skippedLeaseContention";
  }

  try {
    const loaded = await repo.getSchedulerJob(jobId);
    if (!loaded) return "noop";
    const job = loaded.job;

    const isRetryDue =
      job.status === "failed" &&
      job.retryCount < MAX_RETRIES &&
      job.nextRetryAtUtc &&
      Date.parse(job.nextRetryAtUtc) <= nowMs;

    const isScheduledDue =
      job.status === "scheduled" && Date.parse(job.scheduledAtUtc) <= nowMs;

    if (!isScheduledDue && !isRetryDue) {
      return "noop";
    }

    // Never blindly retry uncertain SMTP delivery
    if (job.status === "uncertain") {
      return "noop";
    }

    // Verify user existence, verification state, and preferences before sending
    const profile = await repo.getUserProfile(job.userId).catch(() => null);
    if (!profile || !profile.emailVerified) {
      await repo.updateSchedulerJob(job.jobId, (curr) => ({
        ...curr,
        status: "cancelled",
        lastError: !profile ? "User account deleted" : "Recipient email is not verified",
      }));
      return "cancelled";
    }

    const sessions = await repo.listUserSessions(job.userId);
    let rendered;
    if (job.notificationType === "daily_morning") {
      if (!profile.emailPreferences.dailyMorningEnabled) {
        await repo.updateSchedulerJob(job.jobId, (curr) => ({
          ...curr,
          status: "cancelled",
          lastError: "Daily morning reminders disabled by user",
        }));
        return "cancelled";
      }
      const sessionsForDay = sessions.filter(
        (s) => s.date === job.date && s.status !== "completed"
      );
      if (sessionsForDay.length === 0) {
        await repo.updateSchedulerJob(job.jobId, (curr) => ({
          ...curr,
          status: "cancelled",
          lastError: "No active sessions remaining for date",
        }));
        return "cancelled";
      }
      rendered = renderDailyMorningEmail({
        userName: profile.name,
        date: job.date,
        timezone: profile.timezone,
        sessions: sessionsForDay,
        appUrl: env.APP_URL,
      });
    } else {
      if (!profile.subjectRemindersEnabled || !profile.emailPreferences.subjectRemindersEnabled) {
        await repo.updateSchedulerJob(job.jobId, (curr) => ({
          ...curr,
          status: "cancelled",
          lastError: "Subject reminders disabled by user",
        }));
        return "cancelled";
      }
      const session = sessions.find((s) => s.sessionId === job.sessionId);
      if (
        !session ||
        session.status === "completed" ||
        session.scheduleRevision !== job.scheduleRevision
      ) {
        await repo.updateSchedulerJob(job.jobId, (curr) => ({
          ...curr,
          status: "cancelled",
          lastError: "Session modified, completed, or removed",
        }));
        return "cancelled";
      }
      rendered = renderSubjectReminderEmail({
        userName: profile.name,
        session,
        appUrl: env.APP_URL,
      });
    }

    // Enforce late-delivery grace period (avoid sending outdated reminders hours late)
    const graceMs = env.REMINDER_GRACE_PERIOD_MINUTES * 60_000;
    const scheduledMs = Date.parse(job.scheduledAtUtc);
    if (nowMs - scheduledMs > graceMs) {
      await repo.updateSchedulerJob(job.jobId, (curr) => ({
        ...curr,
        status: "missed",
        emailSubjectSnapshot: rendered.subject,
        lastError: `Exceeded ${env.REMINDER_GRACE_PERIOD_MINUTES}m late-delivery grace period`,
      }));
      return "missed";
    }

    // Mark job as processing before invoking external provider
    await repo.updateSchedulerJob(job.jobId, (curr) => ({
      ...curr,
      status: "processing",
      emailSubjectSnapshot: rendered.subject,
    }));

    const outcome = await emailProvider.send({
      to: profile.email,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      idempotencyKey: job.idempotencyKey,
    });

    if (outcome.status === "provider_accepted") {
      await repo.updateSchedulerJob(job.jobId, (curr) => ({
        ...curr,
        status: "provider_accepted",
        providerMessageId: outcome.messageId,
        sentAtUtc: new Date(nowMs).toISOString(),
        lastError: undefined,
      }));
      await repo.appendEmailLog({
        jobId: job.jobId,
        userId: job.userId,
        notificationType: job.notificationType,
        subject: rendered.subject,
        status: "provider_accepted",
        provider: outcome.provider,
        providerMessageId: outcome.messageId,
      });
      return "sent";
    }

    if (outcome.status === "uncertain") {
      await repo.updateSchedulerJob(job.jobId, (curr) => ({
        ...curr,
        status: "uncertain",
        lastError: outcome.error,
      }));
      await repo.appendEmailLog({
        jobId: job.jobId,
        userId: job.userId,
        notificationType: job.notificationType,
        subject: rendered.subject,
        status: "uncertain",
        provider: outcome.provider,
        error: outcome.error,
      });
      return "uncertain";
    }

    // Confirmed failure before provider acceptance
    const nextRetryCount = job.retryCount + 1;
    const willRetry = outcome.retryable && nextRetryCount < MAX_RETRIES;
    await repo.updateSchedulerJob(job.jobId, (curr) => ({
      ...curr,
      status: "failed",
      retryCount: nextRetryCount,
      nextRetryAtUtc: willRetry ? computeNextRetryIso(nextRetryCount, nowMs) : undefined,
      lastError: outcome.error,
    }));
    await repo.appendEmailLog({
      jobId: job.jobId,
      userId: job.userId,
      notificationType: job.notificationType,
      subject: rendered.subject,
      status: "failed",
      provider: outcome.provider,
      error: outcome.error,
    });
    return "retried";
  } finally {
    await repo.releaseJobLease(jobId);
  }
}

/**
 * Reconciles the due-job index buckets against persistent job files in `scheduler/jobs/`.
 * Ensures worker restarts or missed index updates recover gracefully.
 */
export async function reconcileDueJobIndex(repo: StudyGoRepository): Promise<number> {
  const jobIds = await repo.listAllSchedulerJobIds();
  let reconciled = 0;

  for (const jobId of jobIds) {
    const loaded = await repo.getSchedulerJob(jobId);
    if (!loaded) continue;
    const job = loaded.job;
    // Recover jobs stuck in `processing` if a worker crashed before releasing/updating
    if (job.status === "processing") {
      await repo.updateSchedulerJob(job.jobId, (curr) => ({
        ...curr,
        status: "uncertain",
        lastError: "Worker restarted while job was in processing state; marked uncertain to avoid duplicate SMTP send",
      }));
      reconciled += 1;
      continue;
    }

    if (job.status === "scheduled" || job.status === "failed") {
      const bucket = job.scheduledAtUtc.slice(0, 10);
      await repo.upsertDueJobIndexBucket(bucket, [
        {
          jobId: job.jobId,
          userId: job.userId,
          scheduledAtUtc: job.scheduledAtUtc,
          status: job.status,
          notificationType: job.notificationType,
        },
      ]);
      reconciled += 1;
    }
  }
  return reconciled;
}

export async function runWorkerCycle(
  repo: StudyGoRepository,
  emailProvider: EmailProvider,
  options?: {
    workerId?: string;
    env?: AppEnv;
    nowMs?: number;
    reconcile?: boolean;
  }
): Promise<WorkerCycleStats> {
  const env = options?.env ?? getEnv();
  const workerId = options?.workerId ?? `worker-${process.pid}`;
  const nowMs = options?.nowMs ?? Date.now();

  await repo.ensureInitialized();

  if (options?.reconcile) {
    await reconcileDueJobIndex(repo);
  }

  const stats: WorkerCycleStats = {
    checked: 0,
    claimed: 0,
    sent: 0,
    retried: 0,
    missed: 0,
    cancelled: 0,
    uncertain: 0,
    skippedLeaseContention: 0,
  };

  const todayBucket = new Date(nowMs).toISOString().slice(0, 10);
  const yesterdayBucket = new Date(nowMs - 86_400_000).toISOString().slice(0, 10);
  const allBuckets = await repo.listDueJobBuckets();
  const candidateBuckets = allBuckets.filter((b) => b <= todayBucket && b >= yesterdayBucket);

  const dueJobIds: string[] = [];
  for (const bucketName of candidateBuckets) {
    const bucket = await repo.getDueJobIndexBucket(bucketName);
    if (!bucket) continue;
    for (const entry of bucket.jobs) {
      stats.checked += 1;
      if (
        (entry.status === "scheduled" && Date.parse(entry.scheduledAtUtc) <= nowMs) ||
        entry.status === "failed"
      ) {
        dueJobIds.push(entry.jobId);
      }
    }
  }

  for (const jobId of dueJobIds) {
    const outcome = await processSingleJob(repo, emailProvider, jobId, workerId, env, nowMs);
    if (outcome === "skippedLeaseContention") {
      stats.skippedLeaseContention += 1;
      continue;
    }
    if (outcome === "noop") continue;
    stats.claimed += 1;
    stats[outcome] += 1;
  }

  const prevCheckpoint = await repo.getWorkerCheckpoint().catch(() => null);
  const checkpoint: WorkerCheckpoint = {
    workerId,
    lastPollAtUtc: new Date(nowMs).toISOString(),
    lastReconcileAtUtc: options?.reconcile
      ? new Date(nowMs).toISOString()
      : prevCheckpoint?.lastReconcileAtUtc ?? new Date(nowMs).toISOString(),
    processedCount: (prevCheckpoint?.processedCount ?? 0) + stats.sent,
    failedCount: (prevCheckpoint?.failedCount ?? 0) + stats.retried,
    uncertainCount: (prevCheckpoint?.uncertainCount ?? 0) + stats.uncertain,
    status: "healthy",
  };
  await repo.saveWorkerCheckpoint(checkpoint);

  return stats;
}
