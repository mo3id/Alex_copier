const BOM = "﻿";

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function addBom(csv: string): string {
  return BOM + csv.replace(/^\uFEFF/, "");
}

/**
 * Spreadsheet apps treat a cell that starts with =, +, -, @, tab or CR as a
 * formula. A customer name like "=cmd|' /C calc'!A0" then runs on the machine
 * that opens the export. Prefixing with an apostrophe makes Excel and Sheets
 * show the text as typed; plain numbers (including negatives) are left alone so
 * amounts still export as numbers.
 */
function neutralizeFormula(s: string): string {
  if (!/^[=+\-@\t\r]/.test(s)) return s;
  if (/^-?\d+(\.\d+)?$/.test(s)) return s;
  return "'" + s;
}

/**
 * Mark a value as text for the spreadsheet.
 *
 * Quoting alone does not help: Excel reads 01012345678 and stores 1012345678,
 * dropping the leading zero of every phone number in the export. A cell written
 * as an Excel text formula is what both Excel and Sheets display as text.
 */
const TEXT_PREFIX = "\u0000csv-text:";

export function csvText(value: string | null | undefined): string {
  return TEXT_PREFIX + (value ?? "");
}

function escapeField(value: string): string {
  if (value.startsWith(TEXT_PREFIX)) {
    const raw = value.slice(TEXT_PREFIX.length).replace(/"/g, '""');
    const formula = '=' + '"' + raw + '"';
    // The formula contains quotes, so the field itself has to be quoted too.
    return '"' + formula.replace(/"/g, '""') + '"';
  }
  const s = neutralizeFormula(value ?? "");
  if (/[",\r\n]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function serializeCsv(rows: string[][]): string {
  return rows.map((row) => row.map(escapeField).join(",")).join("\r\n");
}

export function parseCsv(input: string): string[][] {
  const text = stripBom(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (ch === "\r") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      if (text[i] === "\n") i++;
      continue;
    }
    if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    field += ch;
    i++;
  }

  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => !(r.length === 1 && r[0].trim() === ""));
}

export function buildTemplateCsv(
  headers: string[],
  sampleRows: string[][]
): string {
  return serializeCsv([headers, ...sampleRows]);
}

export function downloadFile(filename: string, content: string, mime: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const blob = new Blob(["\ufeff" + content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: string[][]
): void {
  downloadFile(filename.endsWith(".csv") ? filename : filename + ".csv", buildTemplateCsv(headers, rows), "text/csv;charset=utf-8;");
}
