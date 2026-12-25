import { GET as treasuryStatement } from "@/app/api/reports/treasury-statement/route";
import {
  printDate,
  printLabels,
  printMoney,
  printText,
  renderPrintDocument,
  type PrintCell,
  type PrintLang,
} from "@/lib/print-layout";

/**
 * A treasury statement as its own page.
 *
 * The same report endpoint the screen reads answers here, so the paper carries
 * the numbers the screen shows. The print button is a plain link, which means
 * the browser opens the tab and the page prints itself.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const lang: PrintLang = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const target = new URL("/api/reports/treasury-statement", url.origin);
  target.searchParams.set("treasuryId", id);
  for (const key of ["from", "to"]) {
    const value = url.searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  const response = await treasuryStatement(new Request(target, { headers: request.headers }));
  if (!response.ok) {
    return new Response(
      lang === "ar" ? "تعذر تجهيز كشف الخزينة. أعد المحاولة." : "Could not prepare the treasury statement. Try again.",
      { status: response.status, headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  }
  const data = (await response.json()) as {
    treasury: { name: string; company: string; currency?: string };
    from: string | null;
    to: string | null;
    opening: number;
    lines: Array<{
      id: string;
      date: string;
      kind: string;
      voucherNumber: string;
      description: string;
      party: string;
      in: number;
      out: number;
      balance: number;
    }>;
    totals: { in: number; out: number; closing: number; count: number };
  };

  const labels = printLabels(lang);
  const money = (value: number) => printMoney(value, lang);
  const cell = (text: string, align?: "start" | "center" | "end"): PrintCell => (align ? { text, align } : { text });

  const rows: PrintCell[][] = data.lines.map((line) => [
    cell(printDate(line.date, lang)),
    cell(line.voucherNumber || "—"),
    cell(line.description || ""),
    cell(line.party || "—"),
    cell(line.in ? money(line.in) : "", "end"),
    cell(line.out ? money(line.out) : "", "end"),
    cell(money(line.balance), "end"),
  ]);

  const html = renderPrintDocument({
    lang,
    title: lang === "ar" ? "كشف حساب خزنة" : "Treasury statement",
    subtitle: data.treasury.name,
    meta: [
      { label: lang === "ar" ? "الشركة" : "Company", value: data.treasury.company || "—" },
      { label: labels.period, value: `${data.from ?? "…"} — ${data.to ?? "…"}` },
      { label: lang === "ar" ? "رصيد أول المدة" : "Opening balance", value: money(data.opening) },
    ],
    summary: [
      { label: lang === "ar" ? "إجمالي وارد" : "Total in", value: money(data.totals.in) },
      { label: lang === "ar" ? "إجمالي منصرف" : "Total out", value: money(data.totals.out) },
      { label: lang === "ar" ? "عدد الحركات" : "Movements", value: String(data.totals.count) },
      { label: lang === "ar" ? "الرصيد الختامي" : "Closing balance", value: money(data.totals.closing), emphasis: true },
    ],
    columns: [
      { label: lang === "ar" ? "التاريخ" : "Date", nowrap: true },
      { label: lang === "ar" ? "السند" : "Voucher", nowrap: true },
      { label: lang === "ar" ? "البيان" : "Description" },
      { label: lang === "ar" ? "الطرف" : "Party" },
      { label: lang === "ar" ? "وارد" : "In", align: "end" },
      { label: lang === "ar" ? "منصرف" : "Out", align: "end" },
      { label: lang === "ar" ? "الرصيد" : "Balance", align: "end" },
    ],
    rows,
    totals: [
      cell(lang === "ar" ? "الإجمالي" : "Total"),
      cell(""),
      cell(""),
      cell(""),
      cell(money(data.totals.in), "end"),
      cell(money(data.totals.out), "end"),
      cell(money(data.totals.closing), "end"),
    ],
    emptyText: printText(lang, "noData"),
  });

  // ?preview=1 serves the same sheet without the print dialog: a reviewer reads
  // the HTML and the numbers without a modal covering the page.
  const preview = new URL(request.url).searchParams.get("preview") === "1";
  const script = preview ? "" : "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script>";
  const withPrint = html.includes("</body>") ? html.replace("</body>", `${script}</body>`) : `${html}${script}`;
  return new Response(withPrint, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
