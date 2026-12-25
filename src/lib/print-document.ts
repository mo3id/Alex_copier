/** Print an isolated document without needing a user-activated popup. */
export function printHtmlDocument(html: string, title: string): Promise<void> {
  // A real tab with the document in it, opened synchronously on the click: the
  // browser prints a page it has actually loaded. The hidden frame below is only
  // for the case where the popup is blocked.
  if (typeof window !== "undefined" && typeof window.open === "function" && typeof URL !== "undefined") {
    try {
      // The document used to open as a blob:, which has no address a person can
      // reopen, bookmark or hand to someone else. It is handed to a real page
      // instead: the HTML waits in sessionStorage under a one-off key and
      // /print/view/<key> serves it as a normal tab that prints itself.
      const key = `print-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      try {
        window.sessionStorage.setItem(key, html);
      } catch {
        // Storage full or blocked: fall through to the blob below.
      }
      const stored = (() => {
        try {
          return window.sessionStorage.getItem(key) !== null;
        } catch {
          return false;
        }
      })();
      if (stored) {
        const tab = window.open(`/print/view/${key}`, "_blank");
        if (tab) {
          window.setTimeout(() => {
            try {
              window.sessionStorage.removeItem(key);
            } catch {
              /* the tab already has the document */
            }
          }, 120_000);
          return Promise.resolve();
        }
        try {
          window.sessionStorage.removeItem(key);
        } catch {
          /* nothing to clean */
        }
      }
      const printable = html.includes("</body>")
        ? html.replace("</body>", "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script></body>")
        : html;
      const url = URL.createObjectURL(new Blob([printable], { type: "text/html;charset=utf-8" }));
      const tab = window.open(url, "_blank");
      if (tab) {
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return Promise.resolve();
      }
      URL.revokeObjectURL(url);
    } catch {
      // Fall through to the frame: a print that fails loudly beats none.
    }
  }
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.title = title;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    // No sandbox: a sandboxed frame's document is not what the print preview
    // reads, and the sheet came out blank. The markup is ours (built by the
    // templates in this app), never user-supplied HTML.

    Object.assign(frame.style, {
      position: "fixed", left: "-10000px", top: "0", width: "794px", height: "1123px", border: "0",
    });
    const abandon = window.setTimeout(() => {
      frame.remove();
      reject(new Error("Print document did not load"));
    }, 10_000);
    frame.onload = () => {
      const printWindow = frame.contentWindow;
      if (!printWindow) return;
      void Promise.race([
        printWindow.document.fonts.ready,
        new Promise((ready) => window.setTimeout(ready, 3_000)),
      ]).then(() => {
        if (!frame.isConnected) return;
        window.clearTimeout(abandon);
        const fallback = window.setTimeout(() => frame.remove(), 120_000);
        printWindow.addEventListener("afterprint", () => {
          window.clearTimeout(fallback);
          frame.remove();
        }, { once: true });
        try {
          printWindow.focus();
          printWindow.print();
          resolve();
        } catch (error) {
          window.clearTimeout(fallback);
          frame.remove();
          reject(error);
        }
      }).catch((error) => {
        window.clearTimeout(abandon);
        frame.remove();
        reject(error);
      });
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

export type InvoicePrintType = "sale" | "purchase" | "contract" | "return";
export type InvoicePrintFormat = "invoice" | "receipt80" | "receipt58";

export async function printInvoiceDocument(
  type: InvoicePrintType, id: string, format: InvoicePrintFormat, locale: string, title: string,
): Promise<void> {
  const lang = locale === "en" ? "en" : "ar";
  const params = new URLSearchParams({ type, id, format, lang, dir: lang === "ar" ? "rtl" : "ltr" });
  // A real page, opened in its own tab: the browser prints a document it has
  // actually loaded. The sandboxed iframe this replaced printed a blank sheet.
  if (typeof window !== "undefined" && typeof window.open === "function") {
    const printParams = new URLSearchParams({ format, lang, dir: lang === "ar" ? "rtl" : "ltr" });
    // No "noopener" here: a noopener window is returned as null by every
    // browser, so this call always fell through to the sandboxed iframe below —
    // which is exactly the blank sheet that came out of the printer.
    const tab = window.open(`/print/${type}/${encodeURIComponent(id)}?${printParams.toString()}`, "_blank");
    if (tab) {
      // The page is same-origin and prints itself on load; nothing else to do.
      return;
    }
  }
  // A blocked popup still has to print something: fall back to the frame.
  const response = await fetch(`/api/invoices?${params}`, { cache: "no-store", redirect: "error" });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    throw new Error("Invoice print document unavailable");
  }
  await printHtmlDocument(await response.text(), title);
}

/** Rows that fit one A4 page at this print style. */
export const ROWS_PER_PRINT_PAGE = 18;
export const ROWS_PER_PRINT_PAGE_LANDSCAPE = 9;

/** A cheap page estimate: arithmetic only, never a rendered document. */
export function estimatePrintPages(rows: number): number {
  return Math.max(1, Math.ceil(rows / ROWS_PER_PRINT_PAGE));
}

/**
 * The line under a report title: which company, which scope, which period, and
 * when it was printed. A report that carries only a title cannot be filed.
 */
function metaBlock(meta?: PrintMetaField[]): string {
  const fields = (meta ?? []).filter((field) => field && field.value);
  if (fields.length === 0) return "";
  const items = fields
    .map((field) => `<div class="m"><span class="ml">${escapeHtml(field.label)}</span><span class="mv">${escapeHtml(field.value)}</span></div>`)
    .join("");
  return `<div class="meta">${items}</div>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

/** Print plain data from the same rows as export, with repeated table headers. */
export interface PrintMetaField {
  label: string;
  value: string;
}

const NUMERIC_CELL = /^-?\d[\d.,]*$/;

/**
 * Paper width is fixed, so every column has to be measured against what it
 * actually holds. A share of the page says nothing about content: ten columns
 * at 10% each wrapped a product name into four lines while a price column sat
 * half empty. These are the widths the content asks for, in `ch` — the widest
 * value in the column, with the header counted too — and the browser spreads
 * any space left over.
 */
export function printColumnWidths(headers: string[], rows: string[][]): number[] {
  return headers.map((header, index) => {
    const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
    const longest = values.reduce((max, value) => Math.max(max, value.length), 0);
    const headerNeed = Math.ceil(header.length * 1.1);
    if (values.length > 0 && values.every((value) => NUMERIC_CELL.test(value))) {
      // A figure never wraps, so it needs exactly the room it takes.
      return Math.max(4, Math.min(16, Math.max(headerNeed, longest)));
    }
    // A name or a description that runs past the page gets one line and an
    // ellipsis instead of pushing every other column narrow.
    return Math.max(6, Math.min(42, Math.max(headerNeed, longest)));
  });
}

/** How a column has to be drawn: a figure on one line, or long text cut short. */
export function printColumnKinds(
  headers: string[],
  rows: string[][],
): { numeric: boolean[]; cut: boolean[] } {
  const numeric: boolean[] = [];
  const cut: boolean[] = [];
  headers.forEach((_, index) => {
    const values = rows.map((row) => (row[index] ?? "").trim()).filter(Boolean);
    const isNumeric = values.length > 0 && values.every((value) => NUMERIC_CELL.test(value));
    const longest = values.reduce((max, value) => Math.max(max, value.length), 0);
    numeric.push(isNumeric);
    cut.push(!isNumeric && longest > 42);
  });
  return { numeric, cut };
}

/**
 * Does a constant column say something worth printing? A dash, an empty cell and
 * a zero do not: they are the shape of "nothing here", and on paper they read as
 * a broken number rather than as a column that never varied.
 */
function carriesAValue(value: string): boolean {
  const text = value.trim();
  if (text === "" || text === "—" || text === "-" || text === "–") return false;
  const numeric = Number(text.replace(/[\s,٬]/g, ""));
  if (Number.isFinite(numeric) && numeric === 0) return false;
  return true;
}

/**
 * A column that says the same thing on every row is not information on paper —
 * a report filtered to one company prints "الشركة: شركة القطاعي" on 500 rows and
 * pushes everything else narrower. Such a column moves into the header block,
 * once, and the table keeps the columns that actually vary.
 */
function splitConstantColumns(
  headers: string[],
  rows: string[][],
): { headers: string[]; rows: string[][]; constants: PrintMetaField[] } {
  if (rows.length < 2 || headers.length <= 4) return { headers, rows, constants: [] };
  const keep: number[] = [];
  const constants: PrintMetaField[] = [];
  headers.forEach((header, column) => {
    const values = rows.map((row) => (row[column] ?? "").trim());
    const first = values[0];
    const constant = first !== "" && values.every((value) => value === first);
    if (constant) {
      // A constant zero is not a fact about the report, it is the absence of one:
      // printing «سعر الجملة 0» in the header reads as broken data, so a column
      // that is always zero simply leaves the sheet.
      if (carriesAValue(first)) constants.push({ label: header, value: first });
    } else {
      keep.push(column);
    }
  });
  // Never trade a readable table for a header block: keep at least three columns.
  if (keep.length < 3) return { headers, rows, constants: [] };
  return {
    headers: keep.map((column) => headers[column]),
    rows: rows.map((row) => keep.map((column) => row[column] ?? "")),
    constants,
  };
}

export function buildPrintTable(
  title: string,
  rawHeaders: string[],
  rawRows: string[][],
  locale: string,
  rawMeta?: PrintMetaField[],
  options: {
    /**
     * A report sheet shows every column the screen shows, in the same order,
     * even when a column is zero or holds the same value on every row: the
     * column is part of the report, not decoration. Moving it into the header
     * block (or dropping it when it was always zero) printed an engineers'
     * performance sheet with no performance figures on it.
     */
    keepAllColumns?: boolean;
  } = {},
): string {
  const { headers, rows, constants } = options.keepAllColumns
    ? { headers: rawHeaders, rows: rawRows, constants: [] as PrintMetaField[] }
    : splitConstantColumns(rawHeaders, rawRows);
  const meta = [...(rawMeta ?? []), ...constants];
  const lang = locale === "en" ? "en" : "ar";
  const dir = lang === "ar" ? "rtl" : "ltr";
  const header = headers.map((value) => `<th scope="col">${escapeHtml(value)}</th>`).join("");
  const kinds = printColumnKinds(headers, rows);
  const cell = (value: string, index: number) => {
    const text = value ?? "";
    const className = kinds.numeric[index] ? "n" : kinds.cut[index] ? "cut" : "";
    return `<td dir="auto"${className ? ` class="${className}"` : ""}>${escapeHtml(text)}</td>`;
  };
  const widths = printColumnWidths(headers, rows);
  const needed = widths.reduce((sum, width) => sum + width, 0);
  // Wide content needs the wide side of the page, whatever the column count is.
  const landscape = headers.length >= 5 || needed > 95;
  const colgroup = `<colgroup>${widths.map((width) => `<col style="width:${width}ch">`).join("")}</colgroup>`;
  // The sheet is cut into pages of a known row count instead of leaving the
  // break to the browser: a footer has to say «صفحة 3 من 11», and only the
  // document itself can count its pages.
  // How many rows actually fit on one sheet depends on the side of the page and
  // on how many columns the report has: a nine-column landscape sheet holds
  // about half what a four-column portrait one does. Measured by printing the
  // document to A4 PDF and counting pages, not estimated.
  const perPage = Math.max(1, landscape ? ROWS_PER_PRINT_PAGE_LANDSCAPE : ROWS_PER_PRINT_PAGE);
  const pageCount = Math.max(1, Math.ceil(rows.length / perPage));
  // Latin digits, like the rest of the system: the page number next to this
  // date is Latin, and one sheet mixing «٢٤/١٢/٢٠٢٦» with «صفحة 1 من 23» reads
  // as two different documents.
  const printedAt = new Date().toLocaleString(locale === "en" ? "en-GB" : "ar-EG-u-nu-latn", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  // Every sheet carries the same three facts a reader looks for: the period, when
  // it was printed, and which page of how many. Reports supplied the period and
  // the lists did not, so a list printed with a row count and nothing else. The
  // missing two are added here, once, for every document this builder makes.
  const headerMeta: PrintMetaField[] = [...meta];
  const hasField = (label: string) => headerMeta.some((field) => field.label.trim() === label);
  if (!hasField(locale === "en" ? "Period" : "الفترة")) {
    headerMeta.push({
      label: locale === "en" ? "Period" : "الفترة",
      value: locale === "en" ? "As filtered on the screen" : "حسب فلتر الشاشة",
    });
  }
  if (!hasField(locale === "en" ? "Printed at" : "تاريخ الطباعة")) {
    headerMeta.push({ label: locale === "en" ? "Printed at" : "تاريخ الطباعة", value: printedAt });
  }

  const footerLabel = (page: number) =>
    `<div class="foot"><span>${escapeHtml(title)}</span><span>${escapeHtml(printedAt)}</span><span class="p">${escapeHtml(
      locale === "en" ? `Page ${page} of ${pageCount}` : `صفحة ${page} من ${pageCount}`,
    )}</span></div>`;
  const body = Array.from({ length: pageCount }, (_, pageIndex) => {
    const slice = rows.slice(pageIndex * perPage, pageIndex * perPage + perPage);
    const rowsHtml = slice.map((row) => `<tr>${headers.map((_, i) => cell(row[i], i)).join("")}</tr>`).join("");
    return `<section class="sheet"><table>${colgroup}<thead><tr>${header}</tr></thead><tbody>${rowsHtml}</tbody></table>${footerLabel(pageIndex + 1)}</section>`;
  }).join("");
  // More columns on one sheet means a smaller body size; the header keeps its weight.
  const bodySize = headers.length >= 9 ? "9pt" : headers.length >= 7 ? "9.5pt" : "10.5pt";
  // The sheet is its own document, so it cannot inherit the app's font: without
  // this the Arabic falls back to whatever the machine has, and a machine with
  // no Arabic font prints boxes. Cairo is served by the app itself, so the
  // paper does not depend on the internet either.
  const origin = typeof window !== "undefined" && window.location ? window.location.origin : "";
  const fontFace = origin
    ? `@font-face { font-family: "Cairo Print"; src: url("${origin}/fonts/cairo-arabic.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFC, U+200C-200E, U+2010-2011; }
@font-face { font-family: "Cairo Print"; src: url("${origin}/fonts/cairo-latin.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0000-00FF, U+2000-206F, U+20AC; }
`
    : "";
  const fontStack = `"Cairo Print", "Segoe UI", Tahoma, "Noto Naskh Arabic", "Noto Sans Arabic", "DejaVu Sans", Arial, sans-serif`;
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 10mm; }
${fontFace}body { color: #17283a; font: ${bodySize} ${fontStack}; margin: 0; }
h1 { font-size: 17pt; margin: 0 0 5mm; padding-block-end: 2.5mm; border-bottom: 2px solid #17476e; }
table { width: 100%; border-collapse: collapse; table-layout: auto; }
th, td { border: 1px solid #b9c7d1; padding: 1.6mm; text-align: start; vertical-align: top; }
th { overflow-wrap: normal; }
th { background: #dbe8f1; font-weight: 700; print-color-adjust: exact; font-size: ${bodySize}; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
td.n { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
/* Paper has no column width to protect: a long item name wraps onto a second
   line instead of printing as «…», which left the reader with no way to know
   what the row was about. */
td.cut { white-space: normal; overflow-wrap: anywhere; }
.meta { display: flex; flex-wrap: wrap; gap: 3mm 8mm; margin: 0 0 4mm; padding: 2.5mm; border: 1px solid #b9c7d1; background: #f5f8fa; print-color-adjust: exact; }
.meta .m { display: flex; gap: 2mm; font-size: 10.5pt; }
.meta .ml { color: #4a6076; }
.meta .mv { font-weight: 700; }
.sheet { break-after: page; }
.sheet:last-of-type { break-after: auto; }
.foot { display: flex; justify-content: space-between; gap: 4mm; margin-block-start: 3mm; padding-block-start: 2mm; border-top: 1px solid #b9c7d1; font-size: 9.5pt; color: #4a6076; }
.foot .p { font-weight: 700; color: #17283a; }
</style></head><body><h1>${escapeHtml(title)}</h1>${metaBlock(headerMeta)}${body}</body></html>`;
}

/**
 * A treasury voucher printed as its own document.
 *
 * The voucher screens used to call `window.print()` on the page, which printed
 * the app header, the empty form and the buttons — and no voucher. The document
 * comes from the server, so it carries the company's letterhead, the voucher
 * number, the party and the signature lines, at A4 or on an 80mm roll.
 */
export type VoucherDocumentSize = "a4" | "receipt";

export async function printVoucherDocument(
  voucherId: string,
  size: VoucherDocumentSize,
  locale: string,
  title: string,
): Promise<void> {
  const lang = locale === "en" ? "en" : "ar";
  const params = new URLSearchParams({ size, lang });
  const response = await fetch(`/api/treasury/vouchers/${voucherId}/print?${params}`, {
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    throw new Error("Voucher print document unavailable");
  }
  await printHtmlDocument(await response.text(), title);
}

/** One expense printed as its own document (B5). */
export async function printExpenseDocument(expenseId: string, locale: string, title: string): Promise<void> {
  const lang = locale === "en" ? "en" : "ar";
  const response = await fetch(`/api/expenses/${expenseId}/print?lang=${lang}`, {
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    throw new Error("Expense print document unavailable");
  }
  await printHtmlDocument(await response.text(), title);
}
