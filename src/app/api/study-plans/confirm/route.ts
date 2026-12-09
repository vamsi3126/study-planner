import crypto from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { syncNotificationJobsForDates } from "@/lib/notifications/scheduler";
import { toMinutes, parseDateToIso } from "@/lib/parser/normalize";
import { sanitizePlainText } from "@/lib/security/csrf";
import { getRepository } from "@/lib/storage/repository";
import type { StudyPlan, StudySession } from "@/types/domain";

const DraftSessionSchema = z.object({
  date: z
    .string()
    .trim()
    .transform((v) => parseDateToIso(v))
    .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), "Invalid date format (expected DD-MM-YYYY)"),
  subject: z
    .string()
    .trim()
    .max(120)
    .optional()
    .default("")
    .transform((v) => v || "Study Session"),
  chapter: z.string().trim().max(150).optional().default(""),
  topics: z.array(z.string().trim().min(1)).min(1, "At least one topic is required"),
  subtopics: z.array(z.string().trim()).optional().default([]),
  startTime: z
    .string()
    .trim()
    .optional()
    .default("")
    .transform((v) => (/^\d{2}:\d{2}$/.test(v) ? v : "09:00")),
  endTime: z
    .string()
    .trim()
    .optional()
    .default("")
    .transform((v) => (/^\d{2}:\d{2}$/.test(v) ? v : "10:00")),
  notes: z.string().trim().max(1000).optional().default(""),
});

const ConfirmPlanSchema = z.object({
  title: z.string().trim().min(1).max(160).default("Study Schedule"),
  sourceType: z.enum(["pdf", "xlsx", "csv", "manual"]).default("manual"),
  fileName: z.string().max(255).optional(),
  sessions: z.array(DraftSessionSchema).min(1).max(365),
});

export async function POST(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const body = await req.json();
    const parsed = ConfirmPlanSchema.parse(body);

    for (const s of parsed.sessions) {
      if (toMinutes(s.endTime) <= toMinutes(s.startTime)) {
        return NextResponse.json(
          { error: `End time must be after start time for ${s.subject} on ${s.date}` },
          { status: 400 }
        );
      }
    }

    const nowIso = new Date().toISOString();
    const planId = crypto.randomUUID();
    const subjects = Array.from(new Set(parsed.sessions.map((s) => sanitizePlainText(s.subject, 120))));

    const sessions: StudySession[] = parsed.sessions.map((item) => ({
      sessionId: crypto.randomUUID(),
      planId,
      userId: ctx.userId,
      date: item.date,
      subject: sanitizePlainText(item.subject, 120),
      chapter: sanitizePlainText(item.chapter, 150),
      topics: item.topics.map((t, idx) => ({
        topicId: crypto.randomUUID(),
        title: sanitizePlainText(t, 200),
        subtopics: idx === 0 ? item.subtopics.map((st) => sanitizePlainText(st, 150)).filter(Boolean) : [],
        completed: false,
      })),
      startTime: item.startTime,
      endTime: item.endTime,
      notes: sanitizePlainText(item.notes, 1000),
      status: "upcoming",
      scheduleRevision: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));

    const plan: StudyPlan = {
      planId,
      userId: ctx.userId,
      title: sanitizePlainText(parsed.title, 160),
      sourceType: parsed.sourceType,
      fileName: parsed.fileName ? sanitizePlainText(parsed.fileName, 255) : undefined,
      subjects,
      sessionCount: sessions.length,
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const repo = getRepository();
    await repo.saveStudyPlanAndSessions(ctx.userId, plan, sessions);

    const allSessions = await repo.listUserSessions(ctx.userId);
    const affectedDates = sessions.map((s) => s.date);
    const scheduledJobs = await syncNotificationJobsForDates(
      repo,
      ctx.profile,
      allSessions,
      affectedDates
    );

    await repo.appendAuditLog(ctx.userId, "study_plan.confirmed", {
      planId,
      sessionCount: sessions.length,
      scheduledNotifications: scheduledJobs.length,
    });

    return NextResponse.json(
      {
        plan,
        sessions,
        scheduledNotificationsCount: scheduledJobs.length,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
