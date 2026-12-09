import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { extractStudyPlanFromBuffer } from "@/lib/parser";
import { generateSampleCsv, generateSampleXlsx } from "@/lib/parser/templates";

function buildMinimalTextPdf(lines: string[]): Buffer {
  const escaped = lines.map((l) =>
    l.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
  );
  const textOps = escaped
    .map((line, i) => `BT /F1 11 Tf 40 ${740 - i * 20} Td (${line}) Tj ET`)
    .join("\n");

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(textOps, "utf8")} >>\nstream\n${textOps}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

describe("Study Plan Parsers (CSV, XLSX, PDF) & Conflict Detection", () => {
  it("extracts sample CSV rows accurately", async () => {
    const csv = generateSampleCsv();
    const res = await extractStudyPlanFromBuffer("plan.csv", Buffer.from(csv, "utf8"));
    expect(res.sourceType).toBe("csv");
    expect(res.drafts).toHaveLength(3);
    expect(res.drafts[0]).toMatchObject({
      date: "2026-12-10",
      subject: "Mathematics",
      topics: ["Percentages", "Averages", "Number System"],
      startTime: "09:00",
      endTime: "10:00",
      issues: [],
    });
    expect(res.drafts[1].startTime).toBe("11:00");
    expect(res.drafts[2].startTime).toBe("15:00");
  });

  it("extracts Excel XLSX workbooks accurately", async () => {
    const xlsxBuffer = await generateSampleXlsx();
    const res = await extractStudyPlanFromBuffer("plan.xlsx", xlsxBuffer);
    expect(res.sourceType).toBe("xlsx");
    expect(res.drafts).toHaveLength(3);
    expect(res.drafts[2]).toMatchObject({
      date: "2026-12-10",
      subject: "Chemistry",
      topics: ["Atomic Structure"],
      startTime: "15:00",
      endTime: "16:00",
      issues: [],
    });
  });

  it("extracts structured study schedule rows from PDF text", async () => {
    const pdfBuf = buildMinimalTextPdf([
      "10 Dec 2026 | Mathematics | Percentages, Averages | 9:00 AM - 10:00 AM",
      "10 Dec 2026 | Physics | Sound, Waves | 11:00 AM - 12:00 PM",
      "10 Dec 2026 | Chemistry | Atomic Structure | 3:00 PM - 4:00 PM",
    ]);
    const res = await extractStudyPlanFromBuffer("schedule.pdf", pdfBuf);
    expect(res.sourceType).toBe("pdf");
    expect(res.scannedPdfDetected).toBe(false);
    expect(res.drafts).toHaveLength(3);
    expect(res.drafts[0].subject).toBe("Mathematics");
    expect(res.drafts[1].startTime).toBe("11:00");
    expect(res.drafts[2].endTime).toBe("16:00");
  });

  it("flags scanned/empty-text PDFs without fabricating missing data", async () => {
    const emptyPdf = buildMinimalTextPdf([]);
    const res = await extractStudyPlanFromBuffer("scanned.pdf", emptyPdf);
    expect(res.scannedPdfDetected).toBe(true);
    expect(res.drafts).toHaveLength(0);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("detects duplicates, overlapping sessions, and missing required fields", async () => {
    const csv = [
      "Date,Subject,Topics,Start,End",
      "10 Dec 2026,Mathematics,Percentages,9:00 AM,10:00 AM",
      "10 Dec 2026,Mathematics,Percentages,9:00 AM,10:00 AM",
      "10 Dec 2026,Physics,Optics,9:30 AM,10:30 AM",
      ",Chemistry,,11:00 AM,10:00 AM",
    ].join("\n");

    const res = await extractStudyPlanFromBuffer("conflicts.csv", Buffer.from(csv, "utf8"));
    expect(res.drafts[1].issues.some((i) => i.includes("Duplicate"))).toBe(true);
    expect(res.drafts[2].issues.some((i) => i.includes("Overlaps"))).toBe(true);
    expect(res.drafts[3].issues.some((i) => i.includes("Missing or invalid date"))).toBe(true);
    expect(res.drafts[3].issues.some((i) => i.includes("End time must be after start time"))).toBe(
      true
    );
  });

  it("parses DD-MM-YYYY date format accurately", async () => {
    const csv = [
      "Date,Subject,Topics,Start,End",
      "05-12-2026,Mathematics,Linear Algebra,9:00 AM,10:00 AM",
      "09-12-2026,Physics,Thermodynamics,11:00 AM,12:00 PM",
    ].join("\n");
    const res = await extractStudyPlanFromBuffer("ddmmyyyy.csv", Buffer.from(csv, "utf8"));
    expect(res.drafts[0].date).toBe("2026-12-05");
    expect(res.drafts[1].date).toBe("2026-12-09");
  });

  it("parses Excel XLSX files using XML namespace prefixes like <x:workbook>", async () => {
    const zip = new JSZip();
    zip.file(
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`
    );
    zip.file(
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    );
    zip.file(
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`
    );
    zip.file(
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8"?><x:workbook xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><x:sheets><x:sheet name="Plan" sheetId="1" r:id="rId1"/></x:sheets></x:workbook>`
    );
    zip.file(
      "xl/worksheets/sheet1.xml",
      `<?xml version="1.0" encoding="UTF-8"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>Date</x:t></x:is></x:c><x:c r="B1" t="inlineStr"><x:is><x:t>Subject</x:t></x:is></x:c><x:c r="C1" t="inlineStr"><x:is><x:t>Topics</x:t></x:is></x:c><x:c r="D1" t="inlineStr"><x:is><x:t>Start</x:t></x:is></x:c><x:c r="E1" t="inlineStr"><x:is><x:t>End</x:t></x:is></x:c></x:row><x:row r="2"><x:c r="A2" t="inlineStr"><x:is><x:t>09-12-2026</x:t></x:is></x:c><x:c r="B2" t="inlineStr"><x:is><x:t>Mathematics</x:t></x:is></x:c><x:c r="C2" t="inlineStr"><x:is><x:t>Calculus, Integrals</x:t></x:is></x:c><x:c r="D2" t="inlineStr"><x:is><x:t>09:00</x:t></x:is></x:c><x:c r="E2" t="inlineStr"><x:is><x:t>10:00</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`
    );

    const prefixedBuf = await zip.generateAsync({ type: "nodebuffer" });
    const res = await extractStudyPlanFromBuffer("prefixed.xlsx", prefixedBuf);
    expect(res.sourceType).toBe("xlsx");
    expect(res.drafts).toHaveLength(1);
    expect(res.drafts[0]).toMatchObject({
      date: "2026-12-09",
      subject: "Mathematics",
      topics: ["Calculus", "Integrals"],
      startTime: "09:00",
      endTime: "10:00",
    });
  });

  it("rejects mismatched file signatures", async () => {
    await expect(
      extractStudyPlanFromBuffer("fake.pdf", Buffer.from("not a pdf", "utf8"))
    ).rejects.toThrow(/file signature/i);
  });
});
