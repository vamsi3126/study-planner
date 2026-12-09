import crypto from "crypto";
import { extractTextItems, getDocumentProxy, inspectPages, type StructuredTextItem } from "unpdf";
import type { ParsedSessionDraft } from "@/types/domain";
import { mapRowsToDrafts } from "./csv-parser";
import { parseDateToIso, parseTimeRange, parseTimeTo24h, splitListValues } from "./normalize";

interface GroupedLine {
  y: number;
  items: StructuredTextItem[];
  text: string;
}

function groupPageItemsIntoLines(items: StructuredTextItem[]): GroupedLine[] {
  // PDF coordinate Y increases upward; sort descending Y (top to bottom), then ascending X (left to right)
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 4) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: GroupedLine[] = [];
  for (const item of sorted) {
    const str = item.str.trim();
    if (!str) continue;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= 4) {
      last.items.push(item);
      last.items.sort((a, b) => a.x - b.x);
      last.text = last.items.map((i) => i.str.trim()).join(" ");
    } else {
      lines.push({
        y: item.y,
        items: [item],
        text: str,
      });
    }
  }
  return lines;
}

/**
 * Attempts to split a line into columns based on pipe/tab delimiters or wide X coordinate gaps.
 */
function lineToCells(line: GroupedLine): string[] {
  if (line.text.includes("|")) {
    return line.text
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (line.text.includes("\t")) {
    return line.text
      .split("\t")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  // Group items separated by significant horizontal whitespace (> 12pt) into cells
  const cells: string[] = [];
  let current = "";
  let prevEndX = -Infinity;

  for (const item of line.items) {
    const token = item.str.trim();
    if (!token) continue;
    if (prevEndX !== -Infinity && item.x - prevEndX > 12) {
      if (current.trim()) cells.push(current.trim());
      current = token;
    } else {
      current = current ? `${current} ${token}` : token;
    }
    prevEndX = item.x + item.width;
  }
  if (current.trim()) cells.push(current.trim());
  return cells;
}

/**
 * Fallback narrative line parser for lines like:
 * "10 Dec 2026 | Mathematics | Percentages, Averages | 9 AM - 10 AM"
 * or "9:00 AM - 10:00 AM Mathematics: Percentages and Averages"
 */
function parseLinesHeuristically(lines: GroupedLine[]): ParsedSessionDraft[] {
  const drafts: ParsedSessionDraft[] = [];
  let currentDate = "";

  const datePattern =
    /(\d{4}-\d{2}-\d{2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4})/i;
  const timeRangePattern =
    /(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)\s*(?:-|–|—|to)\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i;

  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;

    // Try delimited/columnar cells first if the line has explicit pipes/tabs or multiple columns
    const cells = lineToCells(line);
    if (cells.length >= 4) {
      const rowDate = parseDateToIso(cells[0]);
      if (rowDate) {
        const range = cells[4]
          ? { startTime: parseTimeTo24h(cells[3]), endTime: parseTimeTo24h(cells[4]) }
          : parseTimeRange(cells[3]);
        if (range.startTime && range.endTime) {
          drafts.push({
            tempId: crypto.randomUUID(),
            date: rowDate,
            subject: cells[1] ?? "",
            chapter: "",
            topics: splitListValues(cells[2] ?? ""),
            subtopics: [],
            startTime: range.startTime,
            endTime: range.endTime,
            notes: cells[5] ?? "",
            issues: [],
          });
          continue;
        }
      }
    }

    const dateMatch = datePattern.exec(text);
    const maybeDate = dateMatch ? parseDateToIso(dateMatch[1]) : "";
    const timeMatch = timeRangePattern.exec(text);

    // Date-only heading line (e.g., "December 10, 2026" or "Date: 10 Dec 2026")
    if (maybeDate && !timeMatch && text.length < 48) {
      currentDate = maybeDate;
      continue;
    }

    if (timeMatch) {
      const startTime = parseTimeTo24h(timeMatch[1]);
      const endTime = parseTimeTo24h(timeMatch[2]);
      if (startTime && endTime) {
        let remainder = text;
        if (dateMatch) {
          remainder = remainder.replace(dateMatch[0], " ");
        }
        remainder = remainder
          .replace(timeMatch[0], " ")
          .replace(/\|/g, " ")
          .replace(/\s+/g, " ")
          .trim();

        // Try "Subject: Topics" or "Subject - Topics"
        let subject = "";
        let topics: string[] = [];
        const colonIdx = remainder.indexOf(":");
        if (colonIdx > 0) {
          subject = remainder.slice(0, colonIdx).trim();
          topics = splitListValues(remainder.slice(colonIdx + 1));
        } else {
          const parts = remainder.split(/\s{2,}|\s+-\s+/);
          subject = (parts[0] ?? "").trim();
          topics = parts[1] ? splitListValues(parts.slice(1).join(", ")) : [];
        }

        drafts.push({
          tempId: crypto.randomUUID(),
          date: maybeDate || currentDate,
          subject,
          chapter: "",
          topics,
          subtopics: [],
          startTime,
          endTime,
          notes: "",
          issues: [],
        });
        continue;
      }
    }
  }

  return drafts;
}

export async function parsePdfStudyPlan(buffer: Buffer): Promise<{
  drafts: ParsedSessionDraft[];
  warnings: string[];
  scannedPdfDetected: boolean;
}> {
  const doc = await getDocumentProxy(new Uint8Array(buffer));
  const warnings: string[] = [];

  const inspection = await inspectPages(doc);
  const totalChars = inspection.pages.reduce(
    (sum, p) => sum + p.textLength + p.invisibleTextLength,
    0
  );
  const hasHighImageCoverage = inspection.pages.some((p) => p.imageCoverage > 0.35);
  const scannedPdfDetected = totalChars < 20 && (hasHighImageCoverage || inspection.totalPages > 0);

  if (scannedPdfDetected) {
    warnings.push(
      "This PDF appears to be scanned or image-only with minimal selectable text. Add or correct your schedule manually in the extraction grid below."
    );
    return {
      drafts: [],
      warnings,
      scannedPdfDetected: true,
    };
  }

  const extracted = await extractTextItems(doc);
  const allLines = extracted.items.flatMap((pageItems) => groupPageItemsIntoLines(pageItems));

  // Attempt structured table mapping if header row is detected
  const matrix = allLines.map(lineToCells);
  const headerIdx = matrix.findIndex((row) => {
    const joined = row.join(" ").toLowerCase();
    return (
      joined.includes("date") &&
      joined.includes("subject") &&
      (joined.includes("start") || joined.includes("time") || joined.includes("topic"))
    );
  });

  if (headerIdx >= 0) {
    const tableResult = mapRowsToDrafts(matrix.slice(headerIdx));
    if (tableResult.drafts.length > 0) {
      return {
        drafts: tableResult.drafts,
        warnings: [...warnings, ...tableResult.warnings],
        scannedPdfDetected: false,
      };
    }
  }

  // Fallback to heuristic line-based schedule extraction
  const heuristicDrafts = parseLinesHeuristically(allLines);
  if (heuristicDrafts.length === 0) {
    warnings.push(
      "Could not detect structured study sessions in the PDF text. Review and enter rows manually below."
    );
  }

  return {
    drafts: heuristicDrafts,
    warnings,
    scannedPdfDetected: false,
  };
}
