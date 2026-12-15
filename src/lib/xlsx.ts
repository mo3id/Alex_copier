import { strToU8, zipSync } from "fflate";

/**
 * A tiny, dependency-light XLSX writer.
 *
 * The project exported "Excel" files as CSV for a long time because no
 * spreadsheet library was installed. CSV is not a workbook: Excel warns about
 * the extension and the file has no real cells, frozen header or column widths.
 * This writes the minimum Office Open XML package (a ZIP of small XML parts) so
 * the download is a genuine .xlsx that opens without a warning.
 */

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnName(index: number): string {
  let name = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

export type XlsxColumnType = "text" | "number" | "date" | "datetime";

export interface XlsxOptions {
  columnTypes?: XlsxColumnType[];
  sheetName?: string;
}

function isPlainNumber(value: string): boolean {
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return false;
  // Preserve leading-zero identifiers (phones) and 15+ digit IDs (national IDs) as text.
  if (/^-?0\d+/.test(trimmed)) return false;
  if (trimmed.replace(/[^0-9]/g, "").length >= 15) return false;
  return true;
}

/**
 * An ISO date (or a date-ish string) as an Excel serial number, so the cell is
 * a real date: Excel sorts and filters it as a date instead of a string that
 * looks like one. Returns null when the text is not a date.
 */
export function excelDateSerial(value: string): number | null {
  const trimmed = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day);
  if (Number.isNaN(utc)) return null;
  const epoch = Date.UTC(1899, 11, 30);
  const serial = Math.round((utc - epoch) / 86400000);
  return serial > 0 ? serial : null;
}

function sheetXml(headers: string[], rows: string[][], columnTypes?: XlsxColumnType[]): string {
  const allRows = [headers, ...rows];
  const columnCount = Math.max(
    1,
    ...allRows.map((row) => row.length),
  );
  const lastColumn = columnName(columnCount - 1);
  const lastRow = Math.max(1, allRows.length);

  // A readable width per column, based on the longest cell. Arabic characters
  // are not double-width in Excel, so a simple length cap is enough.
  const widths = Array.from({ length: columnCount }, (_, column) => {
    const longest = allRows.reduce((max, row) => {
      const text = row[column] ?? "";
      return Math.max(max, String(text).length);
    }, 6);
    return Math.min(Math.max(longest + 2, 10), 60);
  });
  const cols = widths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("");

  const body = allRows
    .map((row, rowIndex) => {
      const excelRow = rowIndex + 1;
      const cells = row
        .map((value, columnIndex) => {
          const text = value ?? "";
          const ref = `${columnName(columnIndex)}${excelRow}`;
          const colType = columnTypes?.[columnIndex];
          // The first row is the header and uses the bold style (s="1").
          const style = rowIndex === 0 ? ' s="1"' : "";
          if (rowIndex > 0 && (colType === "date" || colType === "datetime")) {
            const serial = excelDateSerial(text);
            if (serial !== null) {
              const time = colType === "datetime" ? /T(\d{2}):(\d{2})$/.exec(text) : null;
              const fraction = time ? (Number(time[1]) * 60 + Number(time[2])) / 1440 : 0;
              return `<c r="${ref}" s="${colType === "datetime" ? 4 : 3}"><v>${serial + fraction}</v></c>`;
            }
          }
          if (rowIndex > 0 && colType !== "text" && colType !== "date" && colType !== "datetime" && isPlainNumber(text)) {
            return `<c r="${ref}"${style}><v>${escapeXml(text.trim())}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${escapeXml(cellText(text))}</t></is></c>`;
        })
        .join("");
      return `<row r="${excelRow}">${cells}</row>`;
    })
    .join("");

  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

// Kept separate so the cell branch above stays readable; Excel's inline string
// already handles the text, this only normalizes CR/LF inside a cell.
function cellText(value: string): string {
  return value.replace(/\r\n?/g, "\n");
}

const CONTENT_TYPES = `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;

const ROOT_RELS = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;

function workbookXml(sheetName?: string): string {
  const safeName = escapeXml((sheetName || "التقرير").replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "التقرير");
  return `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeName}" sheetId="1" r:id="rId1"/></sheets></workbook>`;
}

const WORKBOOK_RELS = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;

const STYLES = `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="22" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Build the bytes of a one-sheet workbook (exported for tests). */
export function buildXlsx(headers: string[], rows: string[][], options?: XlsxOptions): Uint8Array {
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(CONTENT_TYPES),
    "_rels/.rels": strToU8(ROOT_RELS),
    "xl/workbook.xml": strToU8(workbookXml(options?.sheetName)),
    "xl/_rels/workbook.xml.rels": strToU8(WORKBOOK_RELS),
    "xl/styles.xml": strToU8(STYLES),
    "xl/worksheets/sheet1.xml": strToU8(sheetXml(headers, rows, options?.columnTypes)),
  };
  return zipSync(files, { level: 6 });
}

/** Download a real .xlsx workbook in the browser. */
export function exportRowsToXlsx(filename: string, headers: string[], rows: string[][], options?: XlsxOptions): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const bytes = buildXlsx(headers, rows, options);
  const blob = new Blob([bytes as BlobPart], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const base = filename.replace(/\.(csv|xlsx)$/i, "");
  link.href = url;
  link.download = `${base}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
