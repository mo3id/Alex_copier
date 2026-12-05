import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";

/**
 * Builds a real .xlsx file from the rows a screen is already showing.
 *
 * The rows come from the caller's own authorised view, so this route reads no
 * database and only formats. ExcelJS is imported dynamically: it is a server
 * dependency and must never reach the client bundle.
 */

const MAX_ROWS = 20000;
const MAX_COLUMNS = 60;
const MAX_CELL = 32000;

type Cell = string | number | null | undefined;

interface ExportPayload {
  filename?: string;
  sheetName?: string;
  headers?: string[];
  rows?: Cell[][];
}

function safeSheetName(name: string | undefined): string {
  const cleaned = (name || "Export").replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31);
  return cleaned || "Export";
}

function safeFileName(name: string | undefined): string {
  const base = (name || "export").replace(/[\\/:*?"<>|]+/g, "-").trim() || "export";
  return base.toLowerCase().endsWith(".xlsx") ? base : `${base}.xlsx`;
}

const NUMERIC = /^-?\d+(\.\d+)?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A cell is written as a number when it is one, as a date when it looks like an
 * ISO day (the screens already format those in Cairo time), and as text
 * otherwise. Text never becomes a formula: ExcelJS stores strings as strings,
 * so a value like "=cmd|..." stays visible text.
 */
function toCellValue(value: Cell): string | number | Date {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? value : "";
  const text = String(value).slice(0, MAX_CELL);
  if (NUMERIC.test(text) && !/^-?0\d/.test(text)) return Number(text);
  if (ISO_DATE.test(text)) {
    const [y, m, d] = text.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (!Number.isNaN(date.getTime())) return date;
  }
  return text;
}

export async function POST(request: Request) {
  const user = await requireAuth();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized", code: "UNAUTHORIZED" }, { status: 401 });
  }

  const payload = (await request.json().catch(() => null)) as ExportPayload | null;
  if (!payload || !Array.isArray(payload.headers) || !Array.isArray(payload.rows)) {
    return NextResponse.json({ error: "بيانات التصدير غير صالحة", code: "INVALID_EXPORT" }, { status: 400 });
  }
  if (payload.headers.length === 0 || payload.headers.length > MAX_COLUMNS) {
    return NextResponse.json({ error: "عدد الأعمدة غير صالح", code: "INVALID_COLUMNS" }, { status: 400 });
  }
  if (payload.rows.length > MAX_ROWS) {
    return NextResponse.json(
      { error: `عدد الصفوف أكبر من الحد المسموح (${MAX_ROWS})`, code: "TOO_MANY_ROWS" },
      { status: 400 },
    );
  }

  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Alex Copier";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(safeSheetName(payload.sheetName), {
    views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }],
  });

  sheet.columns = payload.headers.map((header) => ({
    header: String(header).slice(0, 200),
    width: Math.min(45, Math.max(12, String(header).length + 4)),
  }));

  for (const row of payload.rows) {
    sheet.addRow(row.map(toCellValue));
  }

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  headerRow.alignment = { vertical: "middle", horizontal: "right", wrapText: true };
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FFEFF6FF" },
  };
  headerRow.height = 22;

  sheet.eachRow((row, index) => {
    if (index === 1) return;
    row.alignment = { vertical: "middle", horizontal: "right" };
    row.eachCell((cell) => {
      if (cell.value instanceof Date) cell.numFmt = "yyyy-mm-dd";
      if (typeof cell.value === "number") cell.numFmt = "#,##0.00";
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const fileName = safeFileName(payload.filename);

  return new NextResponse(buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    },
  });
}
