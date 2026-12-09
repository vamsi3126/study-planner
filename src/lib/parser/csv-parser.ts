import crypto from "crypto";
import type { ParsedSessionDraft } from "@/types/domain";
import { parseDateToIso, parseTimeRange, parseTimeTo24h, splitListValues } from "./normalize";

/**
 * Parses RFC-4180 CSV text into string rows, supporting quoted commas and embedded newlines.
 */
export function parseCsvMatrix(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell.trim());
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

export type ColumnRole =
  | "date"
  | "subject"
  | "chapter"
  | "topics"
  | "subtopics"
  | "startTime"
  | "endTime"
  | "timeRange"
  | "notes";

export function matchHeaderRole(headerCell: string): ColumnRole | null {
  const h = headerCell.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (!h) return null;
  if (h === "date" || h.includes("study date") || h === "day") return "date";
  if (
    h === "subject" ||
    h === "subjects" ||
    h.includes("course") ||
    h.includes("module") ||
    h.includes("paper") ||
    h.includes("category") ||
    h.includes("section")
  ) {
    return "subject";
  }
  if (h.includes("chapter") || h.includes("unit")) return "chapter";
  if (h.includes("subtopic") || h.includes("sub topic")) return "subtopics";
  if (h.includes("topic") || h.includes("syllabus") || h.includes("content")) return "topics";
  if (
    h === "time" ||
    h.includes("time slot") ||
    h.includes("timing") ||
    h.includes("duration") ||
    h.includes("slot") ||
    h.includes("schedule")
  ) {
    return "timeRange";
  }
  if (h === "start" || h.includes("start time") || h === "from") return "startTime";
  if (h === "end" || h.includes("end time") || h === "to") return "endTime";
  if (h.includes("note") || h.includes("remark") || h.includes("comment")) return "notes";
  return null;
}

export function mapRowsToDrafts(rows: unknown[][]): {
  drafts: ParsedSessionDraft[];
  warnings: string[];
} {
  if (rows.length === 0) {
    return { drafts: [], warnings: ["The uploaded spreadsheet or CSV file is empty."] };
  }

  const headerRow = rows[0].map((c) => String(c ?? "").trim());
  const roleMap = new Map<ColumnRole, number>();
  headerRow.forEach((cell, idx) => {
    const role = matchHeaderRole(cell);
    if (role && !roleMap.has(role)) {
      roleMap.set(role, idx);
    }
  });

  const hasHeaders = roleMap.size >= 2;
  const dataRows = hasHeaders ? rows.slice(1) : rows;
  const warnings: string[] = [];

  if (!hasHeaders) {
    warnings.push(
      "Column headers were not automatically recognized; assumed order: Date, Subject, Topics, Start, End."
    );
    roleMap.set("date", 0);
    roleMap.set("subject", 1);
    roleMap.set("topics", 2);
    roleMap.set("startTime", 3);
    roleMap.set("endTime", 4);
    roleMap.set("notes", 5);
  }

  const drafts: ParsedSessionDraft[] = [];
  for (const row of dataRows) {
    const hasAnyValue = row.some((v) => v !== null && v !== undefined && String(v).trim() !== "");
    if (!hasAnyValue) continue;

    const get = (role: ColumnRole): unknown => {
      const idx = roleMap.get(role);
      return idx !== undefined ? row[idx] : undefined;
    };

    const date = parseDateToIso(get("date"));
    const subject = String(get("subject") ?? "").trim();
    const chapter = String(get("chapter") ?? "").trim();
    const topics = splitListValues(get("topics"));
    const subtopics = splitListValues(get("subtopics"));
    const notes = String(get("notes") ?? "").trim();

    let startTime = parseTimeTo24h(get("startTime"));
    let endTime = parseTimeTo24h(get("endTime"));
    if ((!startTime || !endTime) && roleMap.has("timeRange")) {
      const range = parseTimeRange(String(get("timeRange") ?? ""));
      startTime = startTime || range.startTime;
      endTime = endTime || range.endTime;
    }

    drafts.push({
      tempId: crypto.randomUUID(),
      date,
      subject,
      chapter,
      topics,
      subtopics,
      startTime,
      endTime,
      notes,
      issues: [],
    });
  }

  return { drafts, warnings };
}

export function parseCsvStudyPlan(buffer: Buffer): {
  drafts: ParsedSessionDraft[];
  warnings: string[];
} {
  const text = buffer.toString("utf8");
  const matrix = parseCsvMatrix(text);
  return mapRowsToDrafts(matrix);
}
