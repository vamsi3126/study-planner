import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { buildNotificationJobsForDate, localDateTimeToUtcIso } from "@/lib/notifications/scheduler";
import { renderDailyMorningEmail, renderSubjectReminderEmail } from "@/lib/email/templates";
import type { StudySession, UserProfile } from "@/types/domain";

const sampleProfile: UserProfile = {
  userId: crypto.randomUUID(),
  name: "Rohan",
  email: "rohan@example.com",
  emailVerified: true,
  timezone: "Asia/Kolkata",
  morningReminderTime: "07:00",
  subjectRemindersEnabled: true,
  emailPreferences: {
    dailyMorningEnabled: true,
    subjectRemindersEnabled: true,
    missedSessionAlerts: true,
  },
  theme: "light",
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function makeSession(
  subject: string,
  topics: string[],
  startTime: string,
  endTime: string
): StudySession {
  return {
    sessionId: crypto.randomUUID(),
    planId: crypto.randomUUID(),
    userId: sampleProfile.userId,
    date: "2026-12-10",
    subject,
    chapter: "",
    topics: topics.map((title) => ({
      topicId: crypto.randomUUID(),
      title,
      subtopics: [],
      completed: false,
    })),
    startTime,
    endTime,
    notes: "",
    status: "upcoming",
    scheduleRevision: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

describe("Notification Scheduler & Email Templates", () => {
  it("schedules 4 logical notifications (7 AM, 9 AM, 11 AM, 3 PM IST) for the Dec 10 example", () => {
    const sessions = [
      makeSession("Mathematics", ["Percentages", "Averages", "Number System"], "09:00", "10:00"),
      makeSession("Physics", ["Sound", "Waves"], "11:00", "12:00"),
      makeSession("Chemistry", ["Atomic Structure"], "15:00", "16:00"),
    ];

    const jobs = buildNotificationJobsForDate({
      profile: sampleProfile,
      date: "2026-12-10",
      sessionsOnDate: sessions,
    });

    expect(jobs).toHaveLength(4);
    expect(jobs[0].notificationType).toBe("daily_morning");
    // 07:00 IST = 01:30 UTC
    expect(jobs[0].scheduledAtUtc).toBe("2026-12-10T01:30:00.000Z");

    // 09:00 IST = 03:30 UTC
    expect(jobs[1].subjectLabel).toBe("Mathematics");
    expect(jobs[1].scheduledAtUtc).toBe("2026-12-10T03:30:00.000Z");

    // 11:00 IST = 05:30 UTC
    expect(jobs[2].subjectLabel).toBe("Physics");
    expect(jobs[2].scheduledAtUtc).toBe("2026-12-10T05:30:00.000Z");

    // 15:00 IST = 09:30 UTC
    expect(jobs[3].subjectLabel).toBe("Chemistry");
    expect(jobs[3].scheduledAtUtc).toBe("2026-12-10T09:30:00.000Z");

    // Render morning email & verify content
    const morningEmail = renderDailyMorningEmail({
      userName: sampleProfile.name,
      date: "2026-12-10",
      timezone: "Asia/Kolkata",
      sessions,
      appUrl: "http://localhost:3000",
    });
    expect(morningEmail.subject).toBe("Your study plan for today — December 10");
    expect(morningEmail.text).toContain("Good morning, Rohan!");
    expect(morningEmail.text).toContain("9:00 AM – 10:00 AM");
    expect(morningEmail.text).toContain("Mathematics: Percentages, Averages, Number System");

    const mathEmail = renderSubjectReminderEmail({
      userName: sampleProfile.name,
      session: sessions[0],
      appUrl: "http://localhost:3000",
    });
    expect(mathEmail.subject).toBe("It's time to start Mathematics!");
    expect(mathEmail.text).toContain("- Percentages");
    expect(mathEmail.text).toContain("- Averages");
    expect(mathEmail.text).toContain("- Number System");
  });

  it("handles DST transitions accurately across IANA timezones", () => {
    // America/New_York winter (EST = UTC-5) vs summer (EDT = UTC-4)
    expect(localDateTimeToUtcIso("2026-01-15", "07:00", "America/New_York")).toBe(
      "2026-01-15T12:00:00.000Z"
    );
    expect(localDateTimeToUtcIso("2026-07-15", "07:00", "America/New_York")).toBe(
      "2026-07-15T11:00:00.000Z"
    );
  });
});
