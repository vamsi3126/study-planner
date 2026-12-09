import { NextResponse, type NextRequest } from "next/server";
import { generateSampleCsv, generateSampleXlsx } from "@/lib/parser/templates";

export async function GET(req: NextRequest) {
  const format = req.nextUrl.searchParams.get("format") ?? "csv";

  if (format === "xlsx") {
    const buffer = await generateSampleXlsx();
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="studygo-sample-plan.xlsx"',
      },
    });
  }

  const csv = generateSampleCsv();
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="studygo-sample-plan.csv"',
    },
  });
}
