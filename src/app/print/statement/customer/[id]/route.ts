import { buildCustomerStatement } from "@/lib/customer-statement";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { UNASSIGNED_PART_KEY } from "@/lib/statement-parts";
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
 * A customer statement as its own page.
 *
 * The print button used to build the sheet in the browser from whatever the
 * screen had loaded, then print it through a hidden iframe. This route builds
 * the very same statement on the server — the numbers the accountant reads are
 * the ones the statement API produces — and serves it as a page the browser can
 * open from a plain link.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requireAction("customers", "share");
  if (!actor) {
    const authed = await requireAuth();
    return refuse(authed ? "ليس لديك صلاحية لطباعة كشف العميل." : "انتهت جلستك أو لم تسجل الدخول.", authed ? 403 : 401);
  }
  const { id } = await params;
  const url = new URL(request.url);
  const lang: PrintLang = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const raw = url.searchParams.get("companies") ?? "";
  let companyIds = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (part === UNASSIGNED_PART_KEY ? null : part));
  const scopeCompanyId = companyScopeFilter(actor as CompanyScopedActor);
  if (scopeCompanyId) {
    companyIds = companyIds.length === 0 ? [scopeCompanyId] : companyIds.filter((cid) => cid === scopeCompanyId);
    if (companyIds.length === 0) return refuse("هذا العميل ليس ضمن شركتك.", 403);
  }

  let statement;
  try {
    statement = await buildCustomerStatement(id, { companyIds, locale: lang });
  } catch {
    return refuse("تعذر تجهيز كشف العميل. أعد المحاولة.", 502);
  }
  if (!statement) return refuse("العميل غير موجود.", 404);

  const labels = printLabels(lang);
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const inRange = statement.rows.filter((row) => {
    const day = row.date.slice(0, 10);
    return (!from || day >= from) && (!to || day <= to);
  });
  const money = (value: number) => printMoney(value, lang);
  const typeLabel: Record<string, string> = {
    SALE: printText(lang, "invoice"),
    CASH_RECEIPT: printText(lang, "cashCollection"),
    PAYMENT: printText(lang, "payment"),
    RETURN: printText(lang, "return"),
    TRADE_IN: printText(lang, "tradeIn"),
    CONTRACT_COLLECTION: printText(lang, "contractCollection"),
    SALE_COLLECTION: printText(lang, "saleCollection"),
    SETTLEMENT: printText(lang, "settlement"),
  };

  const cell = (text: string, align?: "start" | "center" | "end"): PrintCell => (align ? { text, align } : { text });
  const rows: PrintCell[][] = inRange.map((row) => [
    cell(printDate(row.date, lang)),
    cell(typeLabel[row.type] ?? row.type),
    cell(row.ref ?? "—"),
    cell(row.description ?? ""),
    cell(row.debit ? money(row.debit) : "", "end"),
    cell(row.credit ? money(row.credit) : "", "end"),
    cell(money(row.balance), "end"),
  ]);

  const html = renderPrintDocument({
    lang,
    title: lang === "ar" ? "كشف حساب عميل" : "Customer statement",
    subtitle: statement.customerName,
    meta: [
      { label: lang === "ar" ? "الهاتف" : "Phone", value: statement.phone ?? "—" },
      ...(statement.companyName ? [{ label: lang === "ar" ? "الشركة" : "Company", value: statement.companyName }] : []),
      ...(from || to ? [{ label: labels.period, value: `${from || "…"} — ${to || "…"}` }] : []),
    ],
    summary: [
      { label: lang === "ar" ? "رصيد افتتاحي" : "Opening balance", value: money(statement.openingBalance) },
      { label: lang === "ar" ? "إجمالي المستحق" : "Total billed", value: money(statement.totalBilled) },
      { label: lang === "ar" ? "إجمالي المدفوع" : "Total paid", value: money(statement.totalPaid) },
      { label: lang === "ar" ? "الرصيد الختامي" : "Closing balance", value: money(statement.closingBalance) },
    ],
    columns: [
      { label: lang === "ar" ? "التاريخ" : "Date" },
      { label: lang === "ar" ? "النوع" : "Type" },
      { label: lang === "ar" ? "المستند" : "Document" },
      { label: lang === "ar" ? "البيان" : "Description" },
      { label: lang === "ar" ? "مدين" : "Debit", align: "end" },
      { label: lang === "ar" ? "دائن" : "Credit", align: "end" },
      { label: lang === "ar" ? "الرصيد" : "Balance", align: "end" },
    ],
    rows,
    totals: [
      cell(lang === "ar" ? "الإجمالي" : "Total", "start"),
      cell(""),
      cell(""),
      cell(""),
      cell(money(inRange.reduce((sum, row) => sum + row.debit, 0)), "end"),
      cell(money(inRange.reduce((sum, row) => sum + row.credit, 0)), "end"),
      cell(money(statement.closingBalance), "end"),
    ],
    emptyText: lang === "ar" ? "لا توجد حركات في هذه الفترة." : "No movements in this period.",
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

function refuse(message: string, status: number) {
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
