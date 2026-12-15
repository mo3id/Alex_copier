import { unzipSync, strFromU8 } from "fflate";

/**
 * Minimal XLSX reader for the import dialog.
 *
 * The exporter already writes real workbooks; until now the importer only read
 * CSV, so a file the page exported could not be fed back. This turns the first
 * worksheet of a workbook into CSV text, which the existing header matching and
 * validation then handle unchanged — one parse path, one set of errors.
 */

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, "&");
}

function textOf(xml: string): string {
  const parts = [...xml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1]));
  return parts.join("");
}

function columnIndex(ref: string): number {
  const letters = (ref.match(/^[A-Z]+/) ?? ["A"])[0];
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

function csvField(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/** Reads the first worksheet and returns it as CSV (comma separated, UTF-8). */
export function xlsxToCsv(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error("الملف ليس ملف إكسل صالح (xlsx)");
  }

  const sharedXml = files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]) : "";
  const shared = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));

  const sheetName = Object.keys(files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort()[0];
  if (!sheetName) throw new Error("الملف لا يحتوي على ورقة عمل");
  const sheet = strFromU8(files[sheetName]);

  const lines: string[] = [];
  for (const rowMatch of sheet.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: string[] = [];
    for (const cellMatch of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] ?? "";
      const body = cellMatch[2] ?? "";
      const ref = (attrs.match(/\br="([A-Z]+\d+)"/) ?? [])[1] ?? "";
      const type = (attrs.match(/\bt="([^"]+)"/) ?? [])[1] ?? "n";
      const raw = (body.match(/<v[^>]*>([\s\S]*?)<\/v>/) ?? [])[1] ?? "";
      let value = "";
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr" || type === "str") value = body.includes("<is>") ? textOf(body) : decodeXml(raw);
      else if (type === "b") value = raw === "1" ? "نعم" : "لا";
      else value = decodeXml(raw);
      const index = ref ? columnIndex(ref) : cells.length;
      while (cells.length < index) cells.push("");
      cells[index] = value;
    }
    if (cells.some((cell) => cell.trim() !== "")) lines.push(cells.map(csvField).join(","));
  }

  return lines.join("\n");
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = Buffer.from(base64, "base64");
  return new Uint8Array(binary);
}
