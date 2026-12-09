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

  it("rejects mismatched file signatures", async () => {
    await expect(
      extractStudyPlanFromBuffer("fake.pdf", Buffer.from("not a pdf", "utf8"))
    ).rejects.toThrow(/file signature/i);
  });
});
