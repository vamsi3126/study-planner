import type { ParsedSessionDraft, StudySession } from "@/types/domain";

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Parses common date formats or JS Date objects into YYYY-MM-DD.
 * Returns "" if missing or unparseable (never invents dates).
 */
export function parseDateToIso(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 30000 && raw < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86_400_000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return `${raw.getUTCFullYear()}-${pad2(raw.getUTCMonth() + 1)}-${pad2(raw.getUTCDate())}`;
  }

  const text = String(raw).trim();
  if (!text) return "";

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    return isValidCalendarDate(y, m, d) ? `${y}-${pad2(m)}-${pad2(d)}` : "";
  }

  // "10 Dec 2026" or "10-Dec-2026" or "10 December 2026"
  const dmyTextMatch = /^(\d{1,2})[\s-]+([A-Za-z]+)[\s,]+(\d{4})$/.exec(text);
  if (dmyTextMatch) {
    const d = Number(dmyTextMatch[1]);
    const m = MONTHS[dmyTextMatch[2].toLowerCase()];
    const y = Number(dmyTextMatch[3]);
    if (m && isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // "Dec 10, 2026" or "December 10 2026"
  const mdyTextMatch = /^([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(text);
  if (mdyTextMatch) {
    const m = MONTHS[mdyTextMatch[1].toLowerCase()];
    const d = Number(mdyTextMatch[2]);
    const y = Number(mdyTextMatch[3]);
    if (m && isValidCalendarDate(y, m, d)) {
      return `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (if first > 12 definitely DMY; default DMY for India/international)
  const slashMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    const y = Number(slashMatch[3]);
    if (second > 12 && isValidCalendarDate(y, first, second)) {
      return `${y}-${pad2(first)}-${pad2(second)}`;
    }
    if (isValidCalendarDate(y, second, first)) {
      return `${y}-${pad2(second)}-${pad2(first)}`;
    }
  }

  return "";
}

/**
 * Parses 12h or 24h time values ("9 AM", "9:30 AM", "09:00", "15:00", Date) into HH:mm.
 * Returns "" if missing or unparseable.
 */
export function parseTimeTo24h(raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw < 1) {
    const totalMins = Math.round(raw * 1440) % 1440;
    return `${pad2(Math.floor(totalMins / 60))}:${pad2(totalMins % 60)}`;
  }
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return `${pad2(raw.getUTCHours())}:${pad2(raw.getUTCMinutes())}`;
  }

  const text = String(raw).trim().replace(/\./g, ":").toUpperCase();
  if (!text) return "";

  const m12 = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/.exec(text);
  if (m12) {
    let hour = Number(m12[1]);
    const min = m12[2] ? Number(m12[2]) : 0;
    const mer = m12[3];
    if (hour < 1 || hour > 12 || min < 0 || min > 59) return "";
    if (mer === "AM" && hour === 12) hour = 0;
    if (mer === "PM" && hour < 12) hour += 12;
    return `${pad2(hour)}:${pad2(min)}`;
  }

  const m24 = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(text);
  if (m24) {
    const hour = Number(m24[1]);
    const min = Number(m24[2]);
    if (hour < 0 || hour > 23 || min < 0 || min > 59) return "";
    return `${pad2(hour)}:${pad2(min)}`;
  }

  return "";
}

export function parseTimeRange(raw: string): { startTime: string; endTime: string } {
  const parts = raw.split(/\s*(?:-|–|—|to)\s*/i);
  if (parts.length !== 2) return { startTime: "", endTime: "" };
  return {
    startTime: parseTimeTo24h(parts[0]),
    endTime: parseTimeTo24h(parts[1]),
  };
}

export function splitListValues(raw: unknown): string[] {
  if (raw === null || raw === undefined) return [];
  const text = String(raw).trim();
  if (!text) return [];
  return text
    .split(/[,\n;|•]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return -1;
  return h * 60 + m;
}

/**
 * Validates each draft row and detects missing info, invalid ranges, duplicates,
 * and overlapping time windows (both within the upload and against existing sessions).
 */
export function validateAndAnnotateDrafts(
  drafts: ParsedSessionDraft[],
  existingSessions: StudySession[] = []
): ParsedSessionDraft[] {
  const seenKeys = new Map<string, number>();

  return drafts.map((draft, idx) => {
    const issues: string[] = [];

    if (!draft.date || !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
      issues.push("Missing or invalid date (expected YYYY-MM-DD)");
    }
    if (!draft.subject.trim()) {
      issues.push("Missing subject");
    }
    if (!draft.startTime || !/^\d{2}:\d{2}$/.test(draft.startTime)) {
      issues.push("Missing or invalid start time");
    }
    if (!draft.endTime || !/^\d{2}:\d{2}$/.test(draft.endTime)) {
      issues.push("Missing or invalid end time");
    }

    const startMin = toMinutes(draft.startTime);
    const endMin = toMinutes(draft.endTime);
    if (startMin >= 0 && endMin >= 0 && endMin <= startMin) {
      issues.push("End time must be after start time");
    }

    if (draft.topics.length === 0) {
      issues.push("No topics listed — add at least one topic");
    }

    if (draft.date && draft.subject && draft.startTime && draft.endTime) {
      const key = `${draft.date}|${draft.subject.trim().toLowerCase()}|${draft.startTime}|${draft.endTime}`;
      if (seenKeys.has(key)) {
        issues.push(`Duplicate of row ${(seenKeys.get(key) ?? 0) + 1}`);
      } else {
        seenKeys.set(key, idx);
      }

      // Check overlaps with other drafts in this upload
      if (startMin >= 0 && endMin > startMin) {
        for (let j = 0; j < drafts.length; j += 1) {
          if (j === idx) continue;
          const other = drafts[j];
          if (other.date !== draft.date) continue;
          const oStart = toMinutes(other.startTime);
          const oEnd = toMinutes(other.endTime);
          if (oStart >= 0 && oEnd > oStart && startMin < oEnd && oStart < endMin) {
            issues.push(`Overlaps with row ${j + 1} (${other.subject || "Untitled"})`);
            break;
          }
        }

        // Check overlaps & duplicates with existing persisted sessions
        for (const existing of existingSessions) {
          if (existing.date !== draft.date) continue;
          const eStart = toMinutes(existing.startTime);
          const eEnd = toMinutes(existing.endTime);
          if (
            existing.subject.trim().toLowerCase() === draft.subject.trim().toLowerCase() &&
            existing.startTime === draft.startTime &&
            existing.endTime === draft.endTime
          ) {
            issues.push(`Matches existing scheduled session (${existing.subject})`);
            break;
          }
          if (eStart >= 0 && eEnd > eStart && startMin < eEnd && eStart < endMin) {
            issues.push(
              `Overlaps existing ${existing.subject} session (${existing.startTime}-${existing.endTime})`
            );
            break;
          }
        }
      }
    }

    return {
      ...draft,
      issues,
    };
  });
}
