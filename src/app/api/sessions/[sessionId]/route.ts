import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { syncNotificationJobsForDates } from "@/lib/notifications/scheduler";
import { toMinutes, parseDateToIso } from "@/lib/parser/normalize";
import { sanitizePlainText } from "@/lib/security/csrf";
import { getRepository } from "@/lib/storage/repository";
import type { ProgressSnapshot, StudySession } from "@/types/domain";

const PatchSessionSchema = z.object({
  date: z
    .string()
    .trim()
    .transform((v) => parseDateToIso(v))
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), "Invalid date (expected DD-MM-YYYY)")
    .optional(),
  subject: z.string().trim().min(1).max(120).optional(),
  chapter: z.string().trim().max(150).optional(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  notes: z.string().trim().max(1000).optional(),
  markCompleted: z.boolean().optional(),
  toggleTopicId: z.string().optional(),
  topics: z
    .array(
      z.object({
        topicId: z.string().optional(),
        title: z.string().trim().min(1),
        subtopics: z.array(z.string()).optional().default([]),
        completed: z.boolean().optional().default(false),
      })
    )
    .optional(),
});

async function persistDailyProgressSnapshot(
  userId: string,
  date: string,
  allSessions: StudySession[]
): Promise<void> {
  const repo = getRepository();
  const daySessions = allSessions.filter((s) => s.date === date);
  let totalTopics = 0;
  let completedTopics = 0;
  let completedSessions = 0;
  let scheduledMinutes = 0;
  let completedMinutes = 0;

  for (const s of daySessions) {
    const mins = Math.max(0, toMinutes(s.endTime) - toMinutes(s.startTime));
    scheduledMinutes += mins;
    if (s.status === "completed") {
      completedSessions += 1;
      completedMinutes += mins;
    }
    totalTopics += s.topics.length;
    completedTopics += s.topics.filter((t) => t.completed).length;
  }

  const snapshot: ProgressSnapshot = {
    date,
    totalTopics,
    completedTopics,
    totalSessions: daySessions.length,
    completedSessions,
    scheduledMinutes,
    completedMinutes,
    updatedAt: new Date().toISOString(),
  };
  await repo.saveProgressSnapshot(userId, snapshot);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const { sessionId } = await context.params;
    const body = await req.json();
    const patch = PatchSessionSchema.parse(body);

    const repo = getRepository();
    let prevDate = "";
    let scheduleChanged = false;
    let validationError: string | null = null;

    const updated = await repo.updateUserSession(ctx.userId, sessionId, (existing) => {
      prevDate = existing.date;
      const nextDate = patch.date ?? existing.date;
      const nextStart = patch.startTime ?? existing.startTime;
      const nextEnd = patch.endTime ?? existing.endTime;

      if (toMinutes(nextEnd) <= toMinutes(nextStart)) {
        validationError = "End time must be after start time.";
        return existing;
      }

      const nowIso = new Date().toISOString();
      let nextTopics = existing.topics;

      if (patch.topics) {
        nextTopics = patch.topics.map((t) => ({
          topicId: t.topicId || crypto.randomUUID(),
          title: sanitizePlainText(t.title, 200),
          subtopics: t.subtopics.map((st) => sanitizePlainText(st, 150)),
          completed: t.completed,
          completedAt: t.completed ? nowIso : undefined,
        }));
      } else if (patch.toggleTopicId) {
        nextTopics = existing.topics.map((t) =>
          t.topicId === patch.toggleTopicId
            ? {
                ...t,
                completed: !t.completed,
                completedAt: !t.completed ? nowIso : undefined,
              }
            : t
        );
      }

      if (patch.markCompleted === true) {
        nextTopics = nextTopics.map((t) => ({
          ...t,
          completed: true,
          completedAt: t.completedAt ?? nowIso,
        }));
      } else if (patch.markCompleted === false) {
        nextTopics = nextTopics.map((t) => ({
          ...t,
          completed: false,
          completedAt: undefined,
        }));
      }

      const allTopicsCompleted =
        nextTopics.length > 0 && nextTopics.every((t) => t.completed);

      const nextStatus =
        patch.markCompleted === true || (patch.markCompleted === undefined && allTopicsCompleted)
          ? "completed"
          : patch.markCompleted === false || existing.status === "completed"
          ? "upcoming"
          : existing.status;

      scheduleChanged =
        nextDate !== existing.date ||
        nextStart !== existing.startTime ||
        nextEnd !== existing.endTime ||
        (patch.subject !== undefined && patch.subject !== existing.subject) ||
        nextStatus !== existing.status;

      return {
        ...existing,
        date: nextDate,
        subject: patch.subject ? sanitizePlainText(patch.subject, 120) : existing.subject,
        chapter:
          patch.chapter !== undefined ? sanitizePlainText(patch.chapter, 150) : existing.chapter,
        startTime: nextStart,
        endTime: nextEnd,
        notes: patch.notes !== undefined ? sanitizePlainText(patch.notes, 1000) : existing.notes,
        topics: nextTopics,
        status: nextStatus,
        completedAt: nextStatus === "completed" ? existing.completedAt ?? nowIso : undefined,
        scheduleRevision: scheduleChanged
          ? existing.scheduleRevision + 1
          : existing.scheduleRevision,
        updatedAt: nowIso,
      };
    });

    if (!updated) {
      return NextResponse.json({ error: "Study session not found" }, { status: 404 });
    }
    if (validationError) {
      return NextResponse.json({ error: validationError }, { status: 400 });
    }

    const allSessions = await repo.listUserSessions(ctx.userId);

    await persistDailyProgressSnapshot(ctx.userId, updated.date, allSessions);
    if (prevDate && prevDate !== updated.date) {
      await persistDailyProgressSnapshot(ctx.userId, prevDate, allSessions);
    }

    if (scheduleChanged) {
      await syncNotificationJobsForDates(
        repo,
        ctx.profile,
        allSessions,
        prevDate === updated.date ? [updated.date] : [prevDate, updated.date]
      );
    }

    return NextResponse.json({ session: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ sessionId: string }> }
) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const { sessionId } = await context.params;
    const repo = getRepository();

    const existing = await repo.getUserSession(ctx.userId, sessionId);
    if (!existing) {
      return NextResponse.json({ error: "Study session not found" }, { status: 404 });
    }

    await repo.deleteUserSession(ctx.userId, sessionId);
    const allSessions = await repo.listUserSessions(ctx.userId);
    await syncNotificationJobsForDates(repo, ctx.profile, allSessions, [existing.date]);

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
