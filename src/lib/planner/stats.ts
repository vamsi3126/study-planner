import { DateTime } from "luxon";
import type { SessionStatus, StudySession } from "@/types/domain";

export interface SubjectStats {
  subject: string;
  totalSessions: number;
  completedSessions: number;
  totalTopics: number;
  completedTopics: number;
  completionPercentage: number;
  scheduledHours: number;
  completedHours: number;
}

export interface DailyProgressPoint {
  date: string;
  label: string;
  scheduledHours: number;
  completedHours: number;
  completedTopics: number;
  totalTopics: number;
}

export interface DashboardStatistics {
  todayDate: string;
  todaySessions: StudySession[];
  nextSession: StudySession | null;
  nextSessionStartsAtIso: string | null;
  dailyCompletionPercentage: number;
  completedTopicsCount: number;
  pendingTopicsCount: number;
  totalTopicsCount: number;
  scheduledStudyHours: number;
  completedSessionHours: number;
  studyStreakDays: number;
  weeklyProgress: DailyProgressPoint[];
  subjectPerformance: SubjectStats[];
  upcomingDeadlines: StudySession[];
  missedSessions: StudySession[];
  overallCompletionPercentage: number;
}

export function resolveEffectiveStatus(
  session: StudySession,
  timezone: string,
  now = DateTime.now()
): SessionStatus {
  if (session.status === "completed") return "completed";
  const localNow = now.setZone(timezone);
  const start = DateTime.fromISO(`${session.date}T${session.startTime}`, { zone: timezone });
  const end = DateTime.fromISO(`${session.date}T${session.endTime}`, { zone: timezone });

  if (!start.isValid || !end.isValid) return session.status;
  if (localNow >= start && localNow <= end) return "ongoing";
  if (localNow > end) return "missed";
  return "upcoming";
}

function durationHours(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  if ([sh, sm, eh, em].some(Number.isNaN)) return 0;
  const mins = Math.max(0, eh * 60 + em - (sh * 60 + sm));
  return Math.round((mins / 60) * 100) / 100;
}

export function computeDashboardStatistics(
  rawSessions: StudySession[],
  timezone: string,
  now = DateTime.now()
): DashboardStatistics {
  const localNow = now.setZone(timezone);
  const todayDate = localNow.toFormat("yyyy-MM-dd");

  const sessions = rawSessions.map((s) => ({
    ...s,
    status: resolveEffectiveStatus(s, timezone, now),
  }));

  const todaySessions = sessions
    .filter((s) => s.date === todayDate)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

  // Find next upcoming (or ongoing) session
  let nextSession: StudySession | null = null;
  let nextSessionStartsAtIso: string | null = null;
  const upcomingCandidates = sessions
    .filter((s) => s.status === "upcoming" || s.status === "ongoing")
    .map((s) => ({
      session: s,
      start: DateTime.fromISO(`${s.date}T${s.startTime}`, { zone: timezone }),
    }))
    .filter((item) => item.start.isValid)
    .sort((a, b) => a.start.toMillis() - b.start.toMillis());

  if (upcomingCandidates.length > 0) {
    nextSession = upcomingCandidates[0].session;
    nextSessionStartsAtIso = upcomingCandidates[0].start.toISO();
  }

  // Daily completion %
  let dailyCompletedUnits = 0;
  let dailyTotalUnits = 0;
  for (const s of todaySessions) {
    if (s.topics.length > 0) {
      dailyTotalUnits += s.topics.length;
      dailyCompletedUnits += s.topics.filter((t) => t.completed).length;
    } else {
      dailyTotalUnits += 1;
      if (s.status === "completed") dailyCompletedUnits += 1;
    }
  }
  const dailyCompletionPercentage =
    dailyTotalUnits > 0 ? Math.round((dailyCompletedUnits / dailyTotalUnits) * 100) : 0;

  // Overall topic and hour metrics
  let completedTopicsCount = 0;
  let totalTopicsCount = 0;
  let scheduledStudyHours = 0;
  let completedSessionHours = 0;
  let completedSessionsCount = 0;

  const subjectMap = new Map<
    string,
    {
      totalSessions: number;
      completedSessions: number;
      totalTopics: number;
      completedTopics: number;
      scheduledHours: number;
      completedHours: number;
    }
  >();

  for (const s of sessions) {
    const hrs = durationHours(s.startTime, s.endTime);
    scheduledStudyHours += hrs;
    if (s.status === "completed") {
      completedSessionHours += hrs;
      completedSessionsCount += 1;
    }

    const topicsLen = s.topics.length;
    const topicsDone = s.topics.filter((t) => t.completed).length;
    totalTopicsCount += topicsLen;
    completedTopicsCount += topicsDone;

    const key = s.subject.trim() || "General";
    const entry = subjectMap.get(key) ?? {
      totalSessions: 0,
      completedSessions: 0,
      totalTopics: 0,
      completedTopics: 0,
      scheduledHours: 0,
      completedHours: 0,
    };
    entry.totalSessions += 1;
    if (s.status === "completed") {
      entry.completedSessions += 1;
      entry.completedHours += hrs;
    }
    entry.scheduledHours += hrs;
    entry.totalTopics += topicsLen;
    entry.completedTopics += topicsDone;
    subjectMap.set(key, entry);
  }

  const subjectPerformance: SubjectStats[] = Array.from(subjectMap.entries())
    .map(([subject, data]) => {
      const denom = data.totalTopics > 0 ? data.totalTopics : data.totalSessions;
      const num = data.totalTopics > 0 ? data.completedTopics : data.completedSessions;
      return {
        subject,
        totalSessions: data.totalSessions,
        completedSessions: data.completedSessions,
        totalTopics: data.totalTopics,
        completedTopics: data.completedTopics,
        completionPercentage: denom > 0 ? Math.round((num / denom) * 100) : 0,
        scheduledHours: Math.round(data.scheduledHours * 10) / 10,
        completedHours: Math.round(data.completedHours * 10) / 10,
      };
    })
    .sort((a, b) => b.scheduledHours - a.scheduledHours);

  // Study streak: consecutive days up to today (or yesterday if today not finished yet) with >= 1 completed session
  const completedDates = new Set(
    sessions.filter((s) => s.status === "completed").map((s) => s.date)
  );
  let streak = 0;
  let cursor = completedDates.has(todayDate)
    ? localNow.startOf("day")
    : localNow.minus({ days: 1 }).startOf("day");
  while (completedDates.has(cursor.toFormat("yyyy-MM-dd"))) {
    streak += 1;
    cursor = cursor.minus({ days: 1 });
  }

  // 7-day rolling weekly progress chart
  const weeklyProgress: DailyProgressPoint[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = localNow.minus({ days: offset }).startOf("day");
    const iso = day.toFormat("yyyy-MM-dd");
    const daySessions = sessions.filter((s) => s.date === iso);
    let sched = 0;
    let comp = 0;
    let tTotal = 0;
    let tDone = 0;
    for (const s of daySessions) {
      const h = durationHours(s.startTime, s.endTime);
      sched += h;
      if (s.status === "completed") comp += h;
      tTotal += s.topics.length;
      tDone += s.topics.filter((t) => t.completed).length;
    }
    weeklyProgress.push({
      date: iso,
      label: day.toFormat("ccc d"),
      scheduledHours: Math.round(sched * 10) / 10,
      completedHours: Math.round(comp * 10) / 10,
      completedTopics: tDone,
      totalTopics: tTotal,
    });
  }

  const upcomingDeadlines = upcomingCandidates.slice(0, 5).map((u) => u.session);
  const missedSessions = sessions
    .filter((s) => s.status === "missed")
    .sort((a, b) => `${b.date}T${b.startTime}`.localeCompare(`${a.date}T${a.startTime}`));

  const overallCompletionPercentage =
    sessions.length > 0 ? Math.round((completedSessionsCount / sessions.length) * 100) : 0;

  return {
    todayDate,
    todaySessions,
    nextSession,
    nextSessionStartsAtIso,
    dailyCompletionPercentage,
    completedTopicsCount,
    pendingTopicsCount: Math.max(0, totalTopicsCount - completedTopicsCount),
    totalTopicsCount,
    scheduledStudyHours: Math.round(scheduledStudyHours * 10) / 10,
    completedSessionHours: Math.round(completedSessionHours * 10) / 10,
    studyStreakDays: streak,
    weeklyProgress,
    subjectPerformance,
    upcomingDeadlines,
    missedSessions,
    overallCompletionPercentage,
  };
}
