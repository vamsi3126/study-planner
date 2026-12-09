import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { syncNotificationJobsForDates } from "@/lib/notifications/scheduler";
import { toMinutes, parseDateToIso } from "@/lib/parser/normalize";
import { computeDashboardStatistics, resolveEffectiveStatus } from "@/lib/planner/stats";
import { sanitizePlainText } from "@/lib/security/csrf";
import { getRepository } from "@/lib/storage/repository";
import type { StudyPlan, StudySession } from "@/types/domain";

const CreateSessionSchema = z.object({
  date: z
    .string()
    .trim()
    .transform((v) => parseDateToIso(v))
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), "Invalid date (expected DD-MM-YYYY)"),
  subject: z.string().trim().min(1).max(120),
  chapter: z.string().trim().max(150).optional().default(""),
  topics: z.array(z.string().trim().min(1)).min(1),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  notes: z.string().trim().max(1000).optional().default(""),
});

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuthenticatedContext();
    const repo = getRepository();
    const rawSessions = await repo.listUserSessions(ctx.userId);
    const plans = await repo.listUserStudyPlans(ctx.userId);

    const subjectFilter = req.nextUrl.searchParams.get("subject")?.trim().toLowerCase();
    const sessionsWithStatus = rawSessions.map((s) => ({
      ...s,
      status: resolveEffectiveStatus(s, ctx.profile.timezone),
    }));

    const filtered = subjectFilter
      ? sessionsWithStatus.filter((s) => s.subject.toLowerCase() === subjectFilter)
      : sessionsWithStatus;

    const stats = computeDashboardStatistics(rawSessions, ctx.profile.timezone);

    return NextResponse.json({
      sessions: filtered,
      plans,
      stats,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const body = await req.json();
    const parsed = CreateSessionSchema.parse(body);

    if (toMinutes(parsed.endTime) <= toMinutes(parsed.startTime)) {
      return NextResponse.json(
        { error: "End time must be after start time." },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const planId = crypto.randomUUID();
    const session: StudySession = {
      sessionId: crypto.randomUUID(),
      planId,
      userId: ctx.userId,
      date: parsed.date,
      subject: sanitizePlainText(parsed.subject, 120),
      chapter: sanitizePlainText(parsed.chapter, 150),
      topics: parsed.topics.map((t) => ({
        topicId: crypto.randomUUID(),
        title: sanitizePlainText(t, 200),
        subtopics: [],
        completed: false,
      })),
      startTime: parsed.startTime,
      endTime: parsed.endTime,
      notes: sanitizePlainText(parsed.notes, 1000),
      status: "upcoming",
      scheduleRevision: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const plan: StudyPlan = {
      planId,
      userId: ctx.userId,
      title: `${session.subject} — ${session.date}`,
      sourceType: "manual",
      subjects: [session.subject],
      sessionCount: 1,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const repo = getRepository();
    await repo.saveStudyPlanAndSessions(ctx.userId, plan, [session]);

    const allSessions = await repo.listUserSessions(ctx.userId);
    await syncNotificationJobsForDates(repo, ctx.profile, allSessions, [session.date]);

    return NextResponse.json({ session }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
