import crypto from "crypto";
import { DateTime } from "luxon";
import type { StudyGoRepository } from "@/lib/storage/repository";
import type { NotificationJob, StudySession, UserProfile } from "@/types/domain";

/**
 * Converts a local date (YYYY-MM-DD) and time (HH:mm) in an IANA timezone to a UTC ISO string.
 */
export function localDateTimeToUtcIso(date: string, hhmm: string, timezone: string): string {
  const dt = DateTime.fromISO(`${date}T${hhmm}`, { zone: timezone });
  if (!dt.isValid) {
    throw new Error(`Invalid local date/time or timezone: ${date} ${hhmm} (${timezone})`);
  }
  return dt.toUTC().toISO()!;
}

export function isValidIanaTimezone(timezone: string): boolean {
  return DateTime.now().setZone(timezone).isValid;
}

export function getTodayLocalDate(timezone: string): string {
  return DateTime.now().setZone(timezone).toFormat("yyyy-MM-dd");
}

export function buildNotificationJobsForDate(input: {
  profile: UserProfile;
  date: string;
  sessionsOnDate: StudySession[];
  nowUtc?: Date;
}): NotificationJob[] {
  const now = input.nowUtc ?? new Date();
  const nowIso = now.toISOString();
  const jobs: NotificationJob[] = [];

  const activeSessions = input.sessionsOnDate.filter((s) => s.status !== "completed");
  if (activeSessions.length === 0) {
    return jobs;
  }

  // 1. Daily morning syllabus email (default 07:00 in user's timezone)
  if (input.profile.emailPreferences.dailyMorningEnabled) {
    const scheduledAtUtc = localDateTimeToUtcIso(
      input.date,
      input.profile.morningReminderTime,
      input.profile.timezone
    );
    const rev = activeSessions.reduce((max, s) => Math.max(max, s.scheduleRevision), 1);
    jobs.push({
      jobId: crypto.randomUUID(),
      userId: input.profile.userId,
      date: input.date,
      notificationType: "daily_morning",
      scheduledAtUtc,
      timezone: input.profile.timezone,
      scheduleRevision: rev,
      idempotencyKey: `${input.profile.userId}:daily_morning:${input.date}:r${rev}:${scheduledAtUtc}`,
      status: "scheduled",
      retryCount: 0,
      subjectLabel: `Daily syllabus (${activeSessions.length} session${activeSessions.length > 1 ? "s" : ""})`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // 2. Subject-specific reminder emails at exact scheduled session start time
  if (
    input.profile.subjectRemindersEnabled &&
    input.profile.emailPreferences.subjectRemindersEnabled
  ) {
    for (const session of activeSessions) {
      const scheduledAtUtc = localDateTimeToUtcIso(
        session.date,
        session.startTime,
        input.profile.timezone
      );
      jobs.push({
        jobId: crypto.randomUUID(),
        userId: input.profile.userId,
        sessionId: session.sessionId,
        date: session.date,
        notificationType: "subject_reminder",
        scheduledAtUtc,
        timezone: input.profile.timezone,
        scheduleRevision: session.scheduleRevision,
        idempotencyKey: `${input.profile.userId}:subject:${session.sessionId}:r${session.scheduleRevision}:${scheduledAtUtc}`,
        status: "scheduled",
        retryCount: 0,
        subjectLabel: session.subject,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  return jobs;
}

/**
 * Cancels obsolete pending jobs for the given local dates and schedules fresh jobs
 * matching the current active plans, sessions, and user preferences.
 */
export async function syncNotificationJobsForDates(
  repo: StudyGoRepository,
  profile: UserProfile,
  allSessions: StudySession[],
  datesToSync: string[]
): Promise<NotificationJob[]> {
  const uniqueDates = Array.from(new Set(datesToSync));
  if (uniqueDates.length === 0) return [];

  await repo.cancelPendingJobs(profile.userId, (job) => uniqueDates.includes(job.date));

  const plans = await repo.listUserStudyPlans(profile.userId);
  const pausedPlanIds = new Set(
    plans.filter((p) => p.isActive === false).map((p) => p.planId)
  );
  const planResumeMap = new Map(
    plans.map((p) => [p.planId, p.resumedFromDate])
  );

  const createdJobs: NotificationJob[] = [];
  const now = new Date();
  for (const date of uniqueDates) {
    const sessionsOnDate = allSessions.filter((s) => {
      if (s.date !== date) return false;
      if (pausedPlanIds.has(s.planId)) return false;
      const resumedFrom = planResumeMap.get(s.planId);
      if (resumedFrom && s.date < resumedFrom) return false;
      return true;
    });
    const jobs = buildNotificationJobsForDate({
      profile,
      date,
      sessionsOnDate,
      nowUtc: now,
    });
    createdJobs.push(...jobs);
  }

  if (createdJobs.length > 0) {
    await repo.saveNotificationJobs(profile.userId, createdJobs);
  }

  return createdJobs;
}
