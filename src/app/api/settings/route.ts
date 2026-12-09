import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertCsrf, handleApiError } from "@/lib/api/http";
import { requireAuthenticatedContext } from "@/lib/auth/session";
import { isValidIanaTimezone, syncNotificationJobsForDates } from "@/lib/notifications/scheduler";
import { sanitizePlainText } from "@/lib/security/csrf";
import { getRepository } from "@/lib/storage/repository";

const UpdateSettingsSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  timezone: z.string().optional(),
  morningReminderTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  subjectRemindersEnabled: z.boolean().optional(),
  emailPreferences: z
    .object({
      dailyMorningEnabled: z.boolean(),
      subjectRemindersEnabled: z.boolean(),
      missedSessionAlerts: z.boolean(),
    })
    .optional(),
  theme: z.enum(["light", "dark", "system"]).optional(),
});

export async function GET() {
  try {
    const ctx = await requireAuthenticatedContext();
    return NextResponse.json({ profile: ctx.profile });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  const csrfErr = assertCsrf(req);
  if (csrfErr) return csrfErr;

  try {
    const ctx = await requireAuthenticatedContext();
    const body = await req.json();
    const patch = UpdateSettingsSchema.parse(body);

    if (patch.timezone && !isValidIanaTimezone(patch.timezone)) {
      return NextResponse.json({ error: "Invalid IANA timezone identifier" }, { status: 400 });
    }

    const repo = getRepository();
    const scheduleSettingsChanged =
      (patch.timezone !== undefined && patch.timezone !== ctx.profile.timezone) ||
      (patch.morningReminderTime !== undefined &&
        patch.morningReminderTime !== ctx.profile.morningReminderTime) ||
      (patch.subjectRemindersEnabled !== undefined &&
        patch.subjectRemindersEnabled !== ctx.profile.subjectRemindersEnabled) ||
      patch.emailPreferences !== undefined;

    const updatedProfile = await repo.updateUserProfile(ctx.userId, (curr) => ({
      ...curr,
      name: patch.name ? sanitizePlainText(patch.name, 100) : curr.name,
      timezone: patch.timezone ?? curr.timezone,
      morningReminderTime: patch.morningReminderTime ?? curr.morningReminderTime,
      subjectRemindersEnabled: patch.subjectRemindersEnabled ?? curr.subjectRemindersEnabled,
      emailPreferences: patch.emailPreferences ?? curr.emailPreferences,
      theme: patch.theme ?? curr.theme,
    }));

    if (scheduleSettingsChanged) {
      const allSessions = await repo.listUserSessions(ctx.userId);
      const activeDates = Array.from(
        new Set(allSessions.filter((s) => s.status !== "completed").map((s) => s.date))
      );
      await syncNotificationJobsForDates(repo, updatedProfile, allSessions, activeDates);
    }

    await repo.appendAuditLog(ctx.userId, "user.settings_updated", {
      timezone: updatedProfile.timezone,
      morningReminderTime: updatedProfile.morningReminderTime,
    });

    return NextResponse.json({ profile: updatedProfile });
  } catch (err) {
    return handleApiError(err);
  }
}
