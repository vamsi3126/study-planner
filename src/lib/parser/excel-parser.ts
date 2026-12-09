import ExcelJS from "exceljs";
import type { ParsedSessionDraft } from "@/types/domain";
import { mapRowsToDrafts } from "./csv-parser";

function extractCellValue(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value;
  if (typeof value === "object") {
    if ("result" in value && value.result !== undefined) {
      return extractCellValue(value.result as ExcelJS.CellValue);
    }
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text).join("");
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text;
    }
    if ("hyperlink" in value && "text" in value) {
      return String(value.text ?? "");
    }
  }
  return value;
}

export async function parseExcelStudyPlan(buffer: Buffer): Promise<{
  drafts: ParsedSessionDraft[];
  warnings: string[];
}> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0);
  if (!sheet) {
    return {
      drafts: [],
      warnings: ["No populated worksheet was found in the Excel file."],
    };
  }

  const rows: unknown[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const rawValues = row.values;
    // ExcelJS row.values is 1-indexed array
    const cells = Array.isArray(rawValues) ? rawValues.slice(1).map(extractCellValue) : [];
    if (cells.some((c) => String(c ?? "").trim() !== "")) {
      rows.push(cells);
    }
  });

  const result = mapRowsToDrafts(rows);
  if (workbook.worksheets.length > 1) {
    result.warnings.unshift(
      `Parsed worksheet "${sheet.name}" (multi-sheet workbooks read the first populated sheet).`
    );
  }
  return result;
}
