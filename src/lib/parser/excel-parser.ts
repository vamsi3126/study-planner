import ExcelJS from "exceljs";
import JSZip from "jszip";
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

/**
 * Strips XML namespace prefixes on element names (e.g. `<x:workbook>` -> `<workbook>`)
 * so ExcelJS can parse spreadsheets exported from Google Sheets, Numbers, or Strict OOXML.
 */
async function normalizePrefixedXlsxZip(buffer: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buffer);
  const normalized = new JSZip();

  for (const [entryPath, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const cleanPath = entryPath
      .replace(/^\/+/, "")
      .replace(/^xl\/Workbook\.xml$/i, "xl/workbook.xml")
      .replace(/^xl\/SharedStrings\.xml$/i, "xl/sharedStrings.xml")
      .replace(/^xl\/Styles\.xml$/i, "xl/styles.xml");

    if (cleanPath.endsWith(".xml") || cleanPath.endsWith(".rels")) {
      let xml = await entry.async("string");
      xml = xml.replace(/<(\/?)(?:[A-Za-z_][\w.-]*):([A-Za-z_][\w.-]*)/g, "<$1$2");
      normalized.file(cleanPath, xml);
    } else {
      const bin = await entry.async("nodebuffer");
      normalized.file(cleanPath, bin);
    }
  }

  return normalized.generateAsync({ type: "nodebuffer" });
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function colLettersToIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0]?.toUpperCase() ?? "";
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Lightweight direct OOXML worksheet reader fallback if ExcelJS cannot open a workbook.
 */
async function parseOoxmlDirectly(buffer: Buffer): Promise<unknown[][]> {
  const zip = await JSZip.loadAsync(buffer);
  const sharedStringsFile = Object.entries(zip.files).find(([name]) =>
    name.toLowerCase().endsWith("xl/sharedstrings.xml")
  )?.[1];

  const sharedStrings: string[] = [];
  if (sharedStringsFile) {
    const sstXml = await sharedStringsFile.async("string");
    const siMatches = sstXml.match(/<(?:[\w.-]+:)?si\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?si>/g) ?? [];
    for (const si of siMatches) {
      const textParts = Array.from(
        si.matchAll(/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g),
        (m) => decodeXmlEntities(m[1])
      );
      sharedStrings.push(textParts.join(""));
    }
  }

  const sheetEntry = Object.entries(zip.files)
    .filter(([name, f]) => !f.dir && /xl\/worksheets\/sheet\d*\.xml$/i.test(name))
    .sort(([a], [b]) => a.localeCompare(b))[0]?.[1];

  if (!sheetEntry) return [];

  const sheetXml = await sheetEntry.async("string");
  const rows: unknown[][] = [];
  const rowMatches =
    sheetXml.match(/<(?:[\w.-]+:)?row\b[^>]*>[\s\S]*?<\/(?:[\w.-]+:)?row>/g) ?? [];

  for (const rowXml of rowMatches) {
    const cells: unknown[] = [];
    const cellMatches =
      rowXml.match(/<(?:[\w.-]+:)?c\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?c>/g) ?? [];

    for (const cellXml of cellMatches) {
      const attrMatch = /<(?:[\w.-]+:)?c\b([^>]*)>/.exec(cellXml);
      const attrs = attrMatch?.[1] ?? "";
      const refMatch = /\br="([A-Z]+\d+)"/i.exec(attrs);
      const typeMatch = /\bt="([^"]+)"/i.exec(attrs);
      const colIdx = refMatch ? colLettersToIndex(refMatch[1]) : cells.length;
      const cellType = typeMatch?.[1] ?? "";

      let val: unknown = "";
      if (cellType === "inlineStr") {
        const tMatch = /<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/.exec(cellXml);
        val = tMatch ? decodeXmlEntities(tMatch[1]) : "";
      } else {
        const vMatch = /<(?:[\w.-]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?v>/.exec(cellXml);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        if (cellType === "s") {
          const sIdx = Number(rawVal);
          val = Number.isInteger(sIdx) ? (sharedStrings[sIdx] ?? "") : rawVal;
        } else if (cellType === "str" || cellType === "b") {
          val = rawVal;
        } else if (rawVal !== "" && !Number.isNaN(Number(rawVal))) {
          val = Number(rawVal);
        } else {
          val = rawVal;
        }
      }
      cells[colIdx] = val;
    }

    if (cells.some((c) => c !== undefined && String(c).trim() !== "")) {
      rows.push(cells.map((c) => (c === undefined ? "" : c)));
    }
  }

  return rows;
}

export async function parseExcelStudyPlan(buffer: Buffer): Promise<{
  drafts: ParsedSessionDraft[];
  warnings: string[];
}> {
  const workbook = new ExcelJS.Workbook();
  let loadedWithExcelJs = false;

  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    loadedWithExcelJs = true;
  } catch {
    try {
      const normalized = await normalizePrefixedXlsxZip(buffer);
      await workbook.xlsx.load(normalized as unknown as ArrayBuffer);
      loadedWithExcelJs = true;
    } catch {
      loadedWithExcelJs = false;
    }
  }

  if (loadedWithExcelJs) {
    const sheet = workbook.worksheets.find((ws) => ws.rowCount > 0);
    if (sheet) {
      const rows: unknown[][] = [];
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const rawValues = row.values;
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
  }

  // Fallback direct OOXML reader for non-standard Excel/Google Sheets exports
  const fallbackRows = await parseOoxmlDirectly(buffer);
  if (fallbackRows.length === 0) {
    return {
      drafts: [],
      warnings: ["No populated worksheet was found in the Excel file."],
    };
  }
  return mapRowsToDrafts(fallbackRows);
}
