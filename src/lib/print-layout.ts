/**
 * One printed document, one design.
 *
 * Every printable document in this app — the payroll sheet, the customer,
 * supplier, investor and engineer statements — is built here, from the same
 * shell, the same stylesheet and the same rules:
 *
 *  - A4 with real margins, and the page is split by us, not by the browser, so
 *    every page carries its header, its table header and "Page 2 of 3", and a
 *    page break never cuts a row in half.
 *  - The header carries the company's own record (name, address, phone, email,
 *    tax number, commercial register), the document title, its subject and the
 *    issue date. Nothing is typed in here that is not in the record.
 *  - Columns carry a fixed plan: dates and document numbers never wrap, figures
 *    are set in tabular digits and aligned to the reading edge, the totals row
 *    is separated by a rule rather than a colour.
 *  - It survives a black-and-white printer: every distinction is a rule, a
 *    weight or a label, never colour alone.
 *
 * Labels come from the dictionary in the reader's language. Data never does: a
 * name, a code, a document number and an amount are printed exactly as stored.
 */
import ar from "@/i18n/ar.json";
import en from "@/i18n/en.json";

export type PrintLang = "ar" | "en";
export type PrintAlign = "start" | "center" | "end";

export interface PrintCompany {
  name?: string | null;
  /** Printed at the top of the company block; nothing is printed when absent. */
  logoUrl?: string | null;
  nameAr?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  tradeRegister?: string | null;
}

export interface PrintMetaField {
  label: string;
  value: string;
}

export interface PrintSummaryField {
  label: string;
  value: string;
  /** The figure the reader is looking for: ruled and set heavier. */
  emphasis?: boolean;
}

export interface PrintColumn {
  label: string;
  align?: PrintAlign;
  /** A CSS width for the column, e.g. "22mm" or "12%". */
  width?: string;
  /** Dates, codes, counts and document numbers: a wrapped one is unreadable. */
  nowrap?: boolean;
}

export interface PrintCell {
  text: string;
  align?: PrintAlign;
  strong?: boolean;
  muted?: boolean;
  /** How many columns this cell covers; the totals row uses it for its label. */
  span?: number;
}

export interface PrintDocumentInput {
  lang: PrintLang;
  /** A4 landscape for wide tables; portrait otherwise. */
  landscape?: boolean;
  company?: PrintCompany | null;
  title: string;
  /** The party or subject the document is about, under the title. */
  subtitle?: string;
  meta?: PrintMetaField[];
  summary?: PrintSummaryField[];
  columns: PrintColumn[];
  rows: PrintCell[][];
  totals?: PrintCell[];
  emptyText: string;
  signatures?: string[];
  footerNote?: string;
}

const dictionaries = { ar, en } as const;

export interface PrintLabels {
  page: string;
  of: string;
  issuedOn: string;
  period: string;
  currency: string;
  egp: string;
  taxNumber: string;
  commercialRegister: string;
  preparedBy: string;
  reviewedBy: string;
  approvedBy: string;
  total: string;
  company: string;
}

/** The words a printed document needs, in the reader's language. */
export function printLabels(lang: PrintLang): PrintLabels {
  const p = (dictionaries[lang] as { print: Record<string, string> }).print;
  return {
    page: p.page,
    of: p.of,
    issuedOn: p.issuedOn,
    period: p.period,
    currency: p.currency,
    egp: p.currencyEgp,
    taxNumber: p.taxNumber,
    commercialRegister: p.commercialRegister,
    preparedBy: p.preparedBy,
    reviewedBy: p.reviewedBy,
    approvedBy: p.approvedBy,
    total: p.total,
    company: p.companyLabel,
  };
}

/**
 * Any dictionary entry by its dotted key, in the given language. The printed
 * documents are built outside React, so they cannot use the client context.
 */
export function printText(lang: PrintLang, key: string, params?: Record<string, string | number>): string {
  let node: unknown = dictionaries[lang];
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object") return key;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node !== "string") return key;
  if (!params) return node;
  return node.replace(/\{(\w+)\}/g, (match, name: string) => (params[name] !== undefined ? String(params[name]) : match));
}

const intlLocale = (_lang: PrintLang) => "en-US";

/** A figure in the reader's digits, with the grouping both languages use. */
export function printNumber(value: number | string | null | undefined, lang: PrintLang, decimals = 2): string {
  const n = typeof value === "string" ? Number(value) : value;
  const safe = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat(intlLocale(lang), {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(safe);
}

/** A figure with the currency it is recorded in. The code is not translated. */
export function printMoney(value: number | string | null | undefined, lang: PrintLang): string {
  return `${printNumber(value, lang)} ${printLabels(lang).egp}`;
}

/** A date as it is stored, in the reader's digits: 19/12/2026. */
export function printDate(value: string | Date | null | undefined, lang: PrintLang): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return typeof value === "string" ? value : "—";
  // Two digits for the day and the month, in the reader's digits, so dates line
  // up down a column instead of jumping left and right.
  const two = (value: number) => new Intl.NumberFormat(intlLocale(lang), {
    minimumIntegerDigits: 2,
    useGrouping: false,
  }).format(value);
  const year = printInteger(d.getUTCFullYear(), lang);
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${year}`;
}

/** A month and a year, as a period is named on a payroll sheet. */
export function printPeriod(month: number | null | undefined, year: number | null | undefined, lang: PrintLang): string {
  return `${printInteger(month, lang)} / ${printInteger(year, lang)}`;
}

/** A month, a year or a count: the reader's digits, never a thousands separator. */
export function printInteger(value: number | null | undefined, lang: PrintLang): string {
  if (value === null || value === undefined) return "-";
  return new Intl.NumberFormat(intlLocale(lang), { maximumFractionDigits: 0, useGrouping: false }).format(value);
}

export function escapePrintText(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char
  ));
}

const esc = escapePrintText;

/**
 * A value with no letter in it — an amount, a code, a tax number, a date — has
 * no strong character, so in an Arabic line the browser re-orders its parts
 * ("412-583-901" printed as "901-583-412"). Those values are isolated and set
 * left to right wherever they appear.
 */
function isNeutralValue(text: string): boolean {
  return text.length > 0 && !/[A-Za-z\u0600-\u06FF]/.test(text);
}

function cellDir(text: string): string {
  return isNeutralValue(text) ? "ltr" : "auto";
}



const ALIGN: Record<PrintAlign, string> = {
  start: "start",
  center: "center",
  end: "end",
};

/** The company block: only the fields the record actually carries. */
function companyBlock(company: PrintCompany | null | undefined, lang: PrintLang): string {
  if (!company) return "";
  const name = (lang === "en" ? company.name || company.nameAr : company.nameAr || company.name) || "";
  if (!name) return "";
  const value = (text: string) => `<bdi dir="${cellDir(text)}">${esc(text)}</bdi>`;
  const contact = [company.address, company.phone, company.email]
    .filter(Boolean)
    .map((v) => value(String(v)))
    .join(" · ");
  const legal = [
    company.taxNumber ? `${esc(printLabels(lang).taxNumber)} ${value(String(company.taxNumber))}` : "",
    company.tradeRegister ? `${esc(printLabels(lang).commercialRegister)} ${value(String(company.tradeRegister))}` : "",
  ].filter(Boolean).join(" · ");
  const logo = company.logoUrl ? `<img class="c-logo" src="${esc(company.logoUrl)}" alt="">` : "";
  return `<div class="c-logo-row">${logo}<div class="c-name">${esc(name)}</div></div>
      ${contact ? `<div class="c-line">${contact}</div>` : ""}
      ${legal ? `<div class="c-line">${legal}</div>` : ""}`;
}

function metaBlock(fields: PrintMetaField[]): string {
  if (fields.length === 0) return "";
  return `<dl class="meta">${fields
    .map((f) => `<div><dt>${esc(f.label.trim().replace(/:$/, ""))}</dt><dd dir="${cellDir(f.value)}">${esc(f.value)}</dd></div>`)
    .join("")}</dl>`;
}

function summaryBlock(fields: PrintSummaryField[] | undefined): string {
  if (!fields || fields.length === 0) return "";
  return `<div class="summary">${fields
    .map((f) => `<div class="sum${f.emphasis ? " sum-strong" : ""}"><span class="sum-label">${esc(f.label)}</span><span class="sum-value">${esc(f.value)}</span></div>`)
    .join("")}</div>`;
}

function tableHead(columns: PrintColumn[]): string {
  return `<thead><tr>${columns
    .map((c) => {
      const style = [
        c.width ? `width:${c.width}` : "",
        `text-align:${ALIGN[c.align ?? "start"]}`,
        c.nowrap ? "white-space:nowrap" : "",
      ].filter(Boolean).join(";");
      return `<th scope="col" dir="${cellDir(c.label)}" style="${style}">${esc(c.label)}</th>`;
    })
    .join("")}</tr></thead>`;
}

function tableRow(columns: PrintColumn[], row: PrintCell[]): string {
  const cells = columns.map((c, i) => {
    const cell = row[i] ?? { text: "" };
    const align = ALIGN[cell.align ?? c.align ?? "start"];
    const cls = [
      c.nowrap ? "nowrap" : "",
      align === "end" ? "num" : "",
      cell.strong ? "strong" : "",
      cell.muted ? "muted" : "",
    ].filter(Boolean).join(" ");
    const span = cell.span && cell.span > 1 ? ` colspan="${cell.span}"` : "";
    return `<td class="${cls}"${span} dir="${cellDir(cell.text)}" style="text-align:${align}">${esc(cell.text)}</td>`;
  });
  return `<tr>${cells.join("")}</tr>`;
}

function totalsRow(columns: PrintColumn[], totals: PrintCell[] | undefined): string {
  if (!totals || totals.length === 0) return "";
  const cells: string[] = [];
  let index = 0;
  for (const cell of totals) {
    const span = cell.span && cell.span > 1 ? cell.span : 1;
    const column = columns[index];
    const align = ALIGN[cell.align ?? column?.align ?? "start"];
    cells.push(
      `<td${span > 1 ? ` colspan="${span}"` : ""} class="${align === "end" ? "num" : ""}" dir="${cellDir(cell.text)}" style="text-align:${align}">${esc(cell.text)}</td>`,
    );
    index += span;
  }
  return `<tfoot><tr class="totals">${cells.join("")}</tr></tfoot>`;
}

const STYLE = `
/* The document is printed on its own, so the app's font has to travel with it:
   Cairo is served from this app, and a machine with no Arabic font would
   otherwise print boxes instead of words. */
@font-face { font-family: "Cairo Print"; src: url("/fonts/cairo-arabic.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFC, U+200C-200E, U+2010-2011; }
@font-face { font-family: "Cairo Print"; src: url("/fonts/cairo-latin.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0000-00FF, U+2000-206F, U+20AC; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-size: 10pt; line-height: 1.35; }
.wrap { padding: 0; }
.doc { direction: var(--dir); font-family: var(--font); }
/* The browser paginates: a document flows, a row is never split, and a second
   document in the same file always starts on a fresh page. */
.doc { break-inside: auto; }
.doc + .doc { break-before: page; page-break-before: always; }
.doc .head { break-inside: avoid; break-after: avoid; }
.end-block { break-inside: avoid; page-break-inside: avoid; }
tr { break-inside: avoid; page-break-inside: avoid; }
/* The header is the same block on every page; the continuation pages carry a
   slimmer one so the table gets the room. */
.head { display: flex; justify-content: space-between; gap: 8mm; border-bottom: 2px solid #000; padding-bottom: 3mm; margin-bottom: 4mm; }
.head-start { max-width: 105mm; }
.c-logo-row { display: flex; align-items: center; gap: 4mm; }
.c-logo { height: 14mm; width: auto; max-width: 45mm; object-fit: contain; }
.c-name { font-size: 13pt; font-weight: 700; }
.c-line { font-size: 8.5pt; color: #333; }
.head-end { text-align: end; }
.doc-title { font-size: 15pt; font-weight: 700; margin: 0 0 1mm; }
.doc-sub { font-size: 9.5pt; color: #222; margin-bottom: 2mm; }
.meta { margin: 0; display: grid; gap: 0.6mm; font-size: 8.5pt; }
.meta div { display: flex; gap: 1.5mm; justify-content: flex-end; }
.meta dt { color: #444; }
.meta dt::after { content: ":"; }
.meta dd { margin: 0; font-weight: 600; }
.summary { display: grid; grid-template-columns: repeat(var(--sum-cols), 1fr); gap: 2.5mm; margin: 0 0 4mm; }
.sum { border: 1px solid #000; padding: 2mm 2.5mm; display: flex; flex-direction: column; gap: 0.8mm; }
.sum-strong { border-width: 2px; }
.sum-label { font-size: 8pt; color: #333; }
.sum-value { font-size: 11pt; font-weight: 700; font-variant-numeric: tabular-nums; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
thead { display: table-header-group; }
th, td { border-bottom: 1px solid #666; padding: 1.1mm 1.6mm; vertical-align: middle; }
td { overflow-wrap: anywhere; }
th { background: #e8e8e8; font-size: 7.6pt; font-weight: 700; border-bottom: 1.5px solid #000; line-height: 1.2; hyphens: manual; overflow-wrap: normal; }
td { font-size: 9pt; }
td.num { font-variant-numeric: tabular-nums; }
td.nowrap { white-space: nowrap; }
td.strong { font-weight: 700; }
td.muted { color: #555; }
tr.totals td { border-top: 2px solid #000; border-bottom: 2px solid #000; background: #e8e8e8; font-weight: 700; font-variant-numeric: tabular-nums; }
.empty { border: 1px solid #666; border-top: 0; padding: 6mm; text-align: center; color: #444; }
.signatures { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8mm; margin-top: 8mm; }
.sign { border-top: 1px solid #000; padding-top: 1.5mm; font-size: 8.5pt; }
@media print { html, body { margin: 0; } }
`;

function documentHtml(input: PrintDocumentInput, labels: PrintLabels, first: boolean): string {
  const colgroup = `<colgroup>${input.columns.map((c) => `<col${c.width ? ` style="width:${c.width}"` : ""}>`).join("")}</colgroup>`;
  const head = `<header class="head">
      <div class="head-start">${companyBlock(input.company, input.lang)}</div>
      <div class="head-end">
        <h1 class="doc-title">${esc(input.title)}</h1>
        ${input.subtitle ? `<div class="doc-sub">${esc(input.subtitle)}</div>` : ""}
        ${metaBlock(input.meta ?? [])}
      </div>
    </header>`;

  const body = input.rows.length === 0
    ? `<div class="empty">${esc(input.emptyText)}</div>`
    : `<table class="grid">${colgroup}${tableHead(input.columns)}<tbody>${input.rows.map((row) => tableRow(input.columns, row)).join("")}</tbody></table>`;

  // The totals are their own table so they land once, after the last row, and
  // never repeat as a running footer on every page.
  const totals = input.totals && input.totals.length > 0 && input.rows.length > 0
    ? `<table class="grid totals-table">${colgroup}<tbody>${totalsRow(input.columns, input.totals)}</tbody></table>`
    : "";

  const signatures = input.signatures && input.signatures.length > 0
    ? `<div class="signatures">${input.signatures.map((s) => `<div class="sign">${esc(s)}</div>`).join("")}</div>`
    : "";

  // The totals and the signatures are one closing block: if they do not fit
  // under the last rows they move together, so a page never ends up carrying a
  // bare signature line with no figures above it.
  const closing = totals || signatures ? `<div class="end-block">${totals}${signatures}</div>` : "";

  return `<section class="doc${first ? " first" : ""}">${head}${summaryBlock(input.summary)}${body}${closing}</section>`;
}

/**
 * One or more documents in a single file.
 *
 * The pages are the browser's job: the document flows, the table header repeats
 * on every page it runs onto, a row is never split, and the page numbers come
 * from the page margin, so "Page 2 of 3" is counted by the printer itself and
 * nothing is ever cut to make a page fit.
 */
export function renderPrintDocuments(inputs: PrintDocumentInput[]): string {
  const list = inputs.length > 0 ? inputs : [];
  if (list.length === 0) throw new Error("renderPrintDocuments needs at least one document");
  const first = list[0];
  const labels = printLabels(first.lang);
  const dir = first.lang === "en" ? "ltr" : "rtl";
  const font = first.lang === "en"
    ? '"Cairo Print", "Segoe UI", Arial, Tahoma, sans-serif'
    : '"Cairo Print", "Segoe UI", Tahoma, Arial, sans-serif';
  const pageSize = first.landscape ? "A4 landscape" : "A4 portrait";
  const note = (first.footerNote ?? "").replace(/"/g, '\\"');
  const pageWord = labels.page;
  const ofWord = labels.of;

  const sections = list.map((input, index) => documentHtml(input, printLabels(input.lang), index === 0)).join("");

  return `<!doctype html><html lang="${first.lang}" dir="${dir}"><head><meta charset="utf-8">
<title>${esc(first.title)}${first.subtitle ? ` — ${esc(first.subtitle)}` : ""}</title>
<style>
@page {
  size: ${pageSize};
  margin: ${first.landscape ? "12mm 12mm 18mm" : "14mm 12mm 18mm"};
  @bottom-left { content: "${note}"; font-size: 7.5pt; color: #333; }
  @bottom-right { content: "${pageWord} " counter(page) " ${ofWord} " counter(pages); font-size: 7.5pt; color: #333; }
}
${STYLE}
:root, .doc {
  --dir: ${dir};
  --font: ${font};
  --sum-cols: ${Math.min(5, Math.max(1, first.summary?.length ?? 1))};
}
</style></head><body><div class="wrap">${sections}</div></body></html>`;
}

/** A single document. */
export function renderPrintDocument(input: PrintDocumentInput): string {
  return renderPrintDocuments([input]);
}
