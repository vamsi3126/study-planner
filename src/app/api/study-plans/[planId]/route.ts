import { DateTime } from "luxon";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { getTodayLocalDate, syncNotificationJobsForDates } from "@/lib/notifications/scheduler";
import { parseDateToIso } from "@/lib/parser/normalize";
import { getRepository } from "@/lib/storage/repository";
import type { StudyPlan, StudySession } from "@/types/domain";

const PatchPlanSchema = z.object({
  isActive: z.boolean().optional(),
  /** Accepts DD-MM-YYYY (preferred) or YYYY-MM-DD */
  continueFromDate: z.string().trim().optional(),
  /** If true, shifts uncompleted sessions starting from the earliest incomplete date onto continueFromDate */
  shiftIncomplete: z.boolean().optional().default(true),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ planId: string }> }
) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const { planId } = await context.params;
    const body = await req.json();
    const parsed = PatchPlanSchema.parse(body);

    const repo = getRepository();
    const plan = await repo.getUserStudyPlan(ctx.userId, planId);
    if (!plan) {
      return NextResponse.json({ error: "Study plan not found" }, { status: 404 });
    }

    const allSessions = await repo.listUserSessions(ctx.userId);
    const planSessions = allSessions.filter((s) => s.planId === planId);
    const affectedDates = new Set<string>(planSessions.map((s) => s.date));

    const nowIso = new Date().toISOString();
    const todayLocal = getTodayLocalDate(ctx.profile.timezone);
    let updatedSessions: StudySession[] = planSessions;
    let nextResumedFrom = plan.resumedFromDate;

    if (parsed.continueFromDate) {
      const normalizedDate = parseDateToIso(parsed.continueFromDate);
      if (!normalizedDate) {
        return NextResponse.json(
          { error: "Invalid continue date. Expected DD-MM-YYYY (e.g. 09-12-2026)." },
          { status: 400 }
        );
      }
      nextResumedFrom = normalizedDate;

      if (parsed.shiftIncomplete) {
        const incomplete = planSessions
          .filter((s) => s.status !== "completed")
          .sort((a, b) => a.date.localeCompare(b.date));

        if (incomplete.length > 0) {
          const earliestIncompleteDate = incomplete[0].date;
          if (earliestIncompleteDate !== normalizedDate) {
            const fromDt = DateTime.fromISO(earliestIncompleteDate, { zone: "utc" });
            const toDt = DateTime.fromISO(normalizedDate, { zone: "utc" });
            const deltaDays = Math.round(toDt.diff(fromDt, "days").days);

            if (deltaDays !== 0) {
              updatedSessions = planSessions.map((s) => {
                if (s.status === "completed") return s;
                const shifted = DateTime.fromISO(s.date, { zone: "utc" })
                  .plus({ days: deltaDays })
                  .toFormat("yyyy-MM-dd");
                affectedDates.add(shifted);
                return {
                  ...s,
                  date: shifted,
                  status: "upcoming",
                  scheduleRevision: s.scheduleRevision + 1,
                  updatedAt: nowIso,
                };
              });
            }
          }
        }
      }
    }

    const nextIsActive = parsed.isActive ?? (parsed.continueFromDate ? true : plan.isActive);

    const updatedPlan: StudyPlan = {
      ...plan,
      isActive: nextIsActive,
      pausedAt: nextIsActive ? undefined : todayLocal,
      resumedFromDate: nextIsActive ? nextResumedFrom : plan.resumedFromDate,
      updatedAt: nowIso,
    };

    await repo.saveStudyPlanAndSessions(ctx.userId, updatedPlan, updatedSessions);

    const refreshedSessions = await repo.listUserSessions(ctx.userId);
    await syncNotificationJobsForDates(
      repo,
      ctx.profile,
      refreshedSessions,
      Array.from(affectedDates)
    );

    await repo.appendAuditLog(ctx.userId, "study_plan.toggled", {
      planId,
      isActive: nextIsActive,
      resumedFromDate: updatedPlan.resumedFromDate ?? null,
    });

    return NextResponse.json({
      plan: updatedPlan,
      sessions: updatedSessions,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ planId: string }> }
) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const { planId } = await context.params;
    const repo = getRepository();

    const deleted = await repo.deleteUserStudyPlan(ctx.userId, planId);
    if (!deleted) {
      return NextResponse.json({ error: "Study plan not found" }, { status: 404 });
    }

    const remainingSessions = await repo.listUserSessions(ctx.userId);
    await syncNotificationJobsForDates(
      repo,
      ctx.profile,
      remainingSessions,
      deleted.affectedDates
    );

    await repo.appendAuditLog(ctx.userId, "study_plan.deleted", {
      planId,
      deletedSessions: deleted.deletedSessionIds.length,
    });

    return NextResponse.json({
      deleted: true,
      planId,
      deletedSessionCount: deleted.deletedSessionIds.length,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
