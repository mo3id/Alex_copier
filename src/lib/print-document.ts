/** Print an isolated document without needing a user-activated popup. */
export function printHtmlDocument(html: string, title: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.title = title;
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    // Allow the browser's print dialog, but never execute scripts in the markup.
    frame.setAttribute("sandbox", "allow-same-origin allow-modals");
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
        new Promise((ready) => window.setTimeout(ready, 1_500)),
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
  const response = await fetch(`/api/invoices?${params}`, { cache: "no-store", redirect: "error" });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    throw new Error("Invoice print document unavailable");
  }
  await printHtmlDocument(await response.text(), title);
}

/** Rows that fit one A4 page at this print style. */
export const ROWS_PER_PRINT_PAGE = 40;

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

export function buildPrintTable(
  title: string,
  headers: string[],
  rows: string[][],
  locale: string,
  meta?: PrintMetaField[],
): string {
  const lang = locale === "en" ? "en" : "ar";
  const dir = lang === "ar" ? "rtl" : "ltr";
  const header = headers.map((value) => `<th scope="col">${escapeHtml(value)}</th>`).join("");
  const cell = (value: string) => {
    const text = value ?? "";
    const numeric = /^-?\d[\d.,]*$/.test(text.trim());
    return `<td dir="auto"${numeric ? ' class="n"' : ""}>${escapeHtml(text)}</td>`;
  };
  const body = rows.map((row) => `<tr>${headers.map((_, i) => cell(row[i])).join("")}</tr>`).join("");
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
@page { size: A4 ${headers.length > 5 ? "landscape" : "portrait"}; margin: 13mm; }
body { color: #17283a; font: 11pt Tahoma, Arial, sans-serif; margin: 0; }
h1 { font-size: 19pt; margin: 0 0 6mm; padding-block-end: 3mm; border-bottom: 2px solid #17476e; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #b9c7d1; padding: 2mm; text-align: start; vertical-align: top; overflow-wrap: anywhere; }
th { background: #dbe8f1; font-weight: 700; print-color-adjust: exact; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
td.n { text-align: end; font-variant-numeric: tabular-nums; }
.meta { display: flex; flex-wrap: wrap; gap: 3mm 8mm; margin: 0 0 5mm; padding: 3mm; border: 1px solid #b9c7d1; background: #f5f8fa; print-color-adjust: exact; }
.meta .m { display: flex; gap: 2mm; font-size: 10pt; }
.meta .ml { color: #4a6076; }
.meta .mv { font-weight: 700; }
</style></head><body><h1>${escapeHtml(title)}</h1>${metaBlock(meta)}<table><thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></body></html>`;
}
