import type { ExtractionResult, StudySession } from "@/types/domain";
import { parseCsvStudyPlan } from "./csv-parser";
import { parseExcelStudyPlan } from "./excel-parser";
import { validateAndAnnotateDrafts } from "./normalize";
import { parsePdfStudyPlan } from "./pdf-parser";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export function detectFileType(
  fileName: string,
  buffer: Buffer
): "pdf" | "xlsx" | "csv" | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) {
    // Check PDF magic bytes (%PDF-)
    if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-") {
      return null;
    }
    return "pdf";
  }
  if (lower.endsWith(".xlsx")) {
    // XLSX is a ZIP archive starting with PK\x03\x04
    if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      return null;
    }
    return "xlsx";
  }
  if (lower.endsWith(".csv")) {
    // Reject binary files pretending to be CSV
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    if (sample.includes(0x00)) return null;
    return "csv";
  }
  return null;
}

export async function extractStudyPlanFromBuffer(
  fileName: string,
  buffer: Buffer,
  existingSessions: StudySession[] = []
): Promise<ExtractionResult> {
  if (buffer.length === 0) {
    throw new Error("Uploaded file is empty.");
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error("File exceeds the 10 MB maximum upload size.");
  }

  const sourceType = detectFileType(fileName, buffer);
  if (!sourceType) {
    throw new Error(
      "Unsupported or invalid file signature. Please upload a valid PDF, XLSX, or CSV file."
    );
  }

  if (sourceType === "csv") {
    const res = parseCsvStudyPlan(buffer);
    return {
      sourceType,
      fileName,
      scannedPdfDetected: false,
      warnings: res.warnings,
      drafts: validateAndAnnotateDrafts(res.drafts, existingSessions),
    };
  }

  if (sourceType === "xlsx") {
    const res = await parseExcelStudyPlan(buffer);
    return {
      sourceType,
      fileName,
      scannedPdfDetected: false,
      warnings: res.warnings,
      drafts: validateAndAnnotateDrafts(res.drafts, existingSessions),
    };
  }

  const res = await parsePdfStudyPlan(buffer);
  return {
    sourceType,
    fileName,
    scannedPdfDetected: res.scannedPdfDetected,
    warnings: res.warnings,
    drafts: validateAndAnnotateDrafts(res.drafts, existingSessions),
  };
}
