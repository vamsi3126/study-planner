import ExcelJS from "exceljs";

export const SAMPLE_STUDY_ROWS = [
  {
    Date: "10 Dec 2026",
    Subject: "Mathematics",
    Chapter: "Arithmetic Foundations",
    Topics: "Percentages, Averages, Number System",
    Start: "9:00 AM",
    End: "10:00 AM",
    Notes: "Solve 20 timed practice questions",
  },
  {
    Date: "10 Dec 2026",
    Subject: "Physics",
    Chapter: "Acoustics & Oscillations",
    Topics: "Sound, Waves",
    Start: "11:00 AM",
    End: "12:00 PM",
    Notes: "Review Doppler effect derivations",
  },
  {
    Date: "10 Dec 2026",
    Subject: "Chemistry",
    Chapter: "Quantum Chemistry",
    Topics: "Atomic Structure",
    Start: "3:00 PM",
    End: "4:00 PM",
    Notes: "Memorize quantum number rules",
  },
];

export function generateSampleCsv(): string {
  const headers = ["Date", "Subject", "Chapter", "Topics", "Start", "End", "Notes"];
  const escape = (v: string) => (v.includes(",") || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [
    headers.join(","),
    ...SAMPLE_STUDY_ROWS.map((row) =>
      [row.Date, row.Subject, row.Chapter, row.Topics, row.Start, row.End, row.Notes]
        .map(escape)
        .join(",")
    ),
  ];
  return lines.join("\r\n");
}

export async function generateSampleXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Study Plan");
  sheet.columns = [
    { header: "Date", key: "Date", width: 16 },
    { header: "Subject", key: "Subject", width: 18 },
    { header: "Chapter", key: "Chapter", width: 24 },
    { header: "Topics", key: "Topics", width: 36 },
    { header: "Start", key: "Start", width: 12 },
    { header: "End", key: "End", width: 12 },
    { header: "Notes", key: "Notes", width: 34 },
  ];
  sheet.getRow(1).font = { bold: true };
  for (const row of SAMPLE_STUDY_ROWS) {
    sheet.addRow(row);
  }
  const arrayBuf = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuf);
}
