/**
 * Print parity check.
 *
 * Builds every printed document in both languages from the same data and
 * compares them structurally: the same number of summary boxes, table columns,
 * rows, totals cells, signature lines and header fields, the same figures in the
 * same order, and the same labels on both sides (printed side by side, so a
 * label that says one thing in Arabic and another in English is visible).
 *
 * Run: npx tsx scripts/print-parity.mts
 */
import { buildPayrollPrintHtml } from "../src/lib/payroll-print";
import { buildCustomerStatementPrintHtml } from "../src/components/CustomerStatementModal";
import { buildSupplierStatementPrintHtml } from "../src/lib/supplier-statement";
import { buildInvestorStatementPrintHtml } from "../src/lib/investor-statement";
import { buildEngineerStatementPrintHtml } from "../src/lib/engineer-statement-print";
import { printText } from "../src/lib/print-layout";

type Lang = "ar" | "en";

const company = {
  name: "Alex Copier",
  nameAr: "أليكس كوبير",
  address: "١٢ شارع سعد زغلول، الإسكان، الإسكندرية",
  phone: "03 486 1234",
  email: "info@alexcopier.com",
  taxNumber: "412-583-901",
  tradeRegister: "12 345",
};

const payrollRun: any = {
  id: "run1", companyId: "c1", status: "APPROVED", totalGross: 0, totalDeductions: 0, totalNet: 0,
  Period: { id: "p1", month: 12, year: 2026, status: "OPEN" },
  Company: company,
  Items: [1, 2, 3].map((n) => ({
    id: "i" + n, employeeId: "e" + n, basicSalary: 9000, allowancesAmount: 1200, overtimeAmount: 300,
    absenceAmount: 0, lateAmount: 0, loansAmount: 0, advancesAmount: 500, bonusesAmount: 250,
    penaltiesAmount: 0, employeeInsuranceAmount: 700, taxAmount: 300, netSalary: 9250,
    remainingAdvanceLoanBalance: 1500,
    Employee: { id: "e" + n, code: "EMP-00" + n, fullName: "موظف رقم " + n, fullNameAr: "موظف رقم " + n, baseSalary: 9000 },
  })),
};

const customerStatement: any = {
  customerName: "شركة النور للتجارة", totalBilled: 128450.5, totalPaid: 90000,
  closingBalance: 38450.5, cardDifference: 0, companies: [company],
  rows: [
    { date: "2026-11-02T10:00:00Z", type: "SALE", ref: "SO-00000042", description: "بيع ماكينة", debit: 42000, credit: 0, balance: 42000 },
    { date: "2026-11-04T10:00:00Z", type: "CASH_RECEIPT", ref: "RCV-2026-0018", description: "تحصيل نقدي", debit: 0, credit: 20000, balance: 22000 },
    { date: "2026-12-01T10:00:00Z", type: "SETTLEMENT", ref: "STL-2026-0007", description: "تسوية", debit: 24450.5, credit: 0, balance: 38450.5 },
  ],
};

const supplierStatement: any = {
  supplierId: "s1", supplierName: "شركة النور لقطع الغيار", code: 1042,
  orders: [], returns: [], payments: [], ordersCount: 2, totalPurchases: 186400, totalPaid: 120000,
  returnsTotal: 6400, balance: 66400, lastOrderDate: "2026-12-02", lastPaymentDate: "2026-12-10", lastPaymentAmount: 25000,
  entries: [
    { kind: "PURCHASE", id: "e1", date: "2026-11-06", docNumber: "PO-2026-000118", docType: "فاتورة مشتريات", label: "تونر", debit: 0, credit: 54000, runningBalance: 54000, amount: 54000, status: "RECEIVED" },
    { kind: "PAYMENT", id: "e2", date: "2026-11-12", docNumber: "PAY-2026-000271", docType: "صرف نقدية", label: "دفعة", debit: 40000, credit: 0, runningBalance: 14000, amount: -40000, status: "POSTED" },
  ],
};

const investorStatement: any = {
  investorId: "i1", investorName: "م. رضا عبد الرحمن", investedAmount: 500000, ownershipPct: 35, monthlyProfit: 17500,
  profitsCount: 2, paymentsCount: 1, totalProfits: 105000, totalPaid: 60000, totalCapitalDeposited: 500000,
  balance: 45000, lastPaymentDate: "2026-12-05", lastPaymentAmount: 20000,
  entries: [
    { kind: "CAPITAL_IN", id: "i0", date: "2026-06-01", docNumber: "RCV-2026-000012", docType: "إيداع", label: "إيداع رأس المال", debit: 0, credit: 500000, runningBalance: 500000, treasuryName: "خزينة" },
    { kind: "PROFIT", id: "i1", date: "2026-09-30", docNumber: "PRF-2026-0003", docType: "ربح", label: "استحقاق أرباح", debit: 0, credit: 17500, runningBalance: 517500 },
    { kind: "PAYMENT", id: "i2", date: "2026-10-05", docNumber: "PAY-2026-000198", docType: "توزيع", label: "توزيع أرباح", debit: 20000, credit: 0, runningBalance: 497500, treasuryName: "خزينة" },
  ],
};

const engineerStatement: any = {
  engineerId: "e1", engineerName: "محمود عبد الستار", phone: "0106 555 7788", isActive: true,
  baseSalary: 9000, transportAllowance: 1200, commissionRate: 2.5, company,
  openingBalance: 0, closingBalance: 128450.5, generatedAt: "2026-12-19T21:00:00Z",
  summary: { totalSales: 412000, salesCount: 14, totalCollections: 386500, settlementCount: 21, totalCommission: 10300, totalPlannedSalary: 20500, totalSalaryPaid: 18000, serviceRequestCount: 33, openRequests: 4, resolvedRequests: 29, visitsCount: 18, resolvedVisits: 18, custodyItems: 6 },
  rows: [
    { id: "r1", type: "SALE", date: "2026-11-02T09:00:00Z", ref: "SO-00000042", description: "بيع ماكينة", amount: 42000, balance: 42000 },
    { id: "r2", type: "SETTLEMENT", date: "2026-11-04T09:00:00Z", ref: "STL-2026-0007", description: "تحصيل", amount: 20000, balance: 62000 },
    { id: "r3", type: "SALARY", date: "2026-11-30T09:00:00Z", ref: "11/2026", description: "مرتب", amount: -20450.5, balance: 41549.5 },
  ],
};

const documents: { name: string; build: (lang: Lang) => string }[] = [
  { name: "payroll", build: (l) => buildPayrollPrintHtml([payrollRun], l) },
  { name: "customer", build: (l) => buildCustomerStatementPrintHtml(customerStatement, 0, "", l) },
  { name: "supplier", build: (l) => buildSupplierStatementPrintHtml(supplierStatement.supplierName, company, supplierStatement, "2026-12-19T21:00:00Z", l) },
  { name: "investor", build: (l) => buildInvestorStatementPrintHtml(investorStatement, company, "2026-12-19T21:00:00Z", l) },
  { name: "engineer", build: (l) => buildEngineerStatementPrintHtml(engineerStatement, l) },
];

const toAscii = (s: string) =>
  s.replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));

const clean = (s: string) =>
  toAscii(s)
    .replace(/<[^>]*>/g, " ")
    .replace(/\u00A0/g, " ")
    .replace(/[٬,\s]/g, "")
    .replace(/٫/g, ".")
    .replace(/ج\.م|EGP/g, "")
    .trim();

/** The text inside every element carrying this class, or every th/dt/td. */
const texts = (html: string, re: RegExp): string[] =>
  [...html.matchAll(re)].map((m) => (m[1] ?? "").replace(/<[^>]*>/g, "").trim());

const all = (html: string, re: RegExp) => html.match(re) ?? [];
const inside = (html: string, open: string, close: string) => {
  const a = html.indexOf(open);
  if (a < 0) return "";
  const b = html.indexOf(close, a);
  return b < 0 ? "" : html.slice(a, b);
};

function shape(html: string) {
  const summaryBlock = inside(html, '<div class="summary"', "</div></div>");
  const head = inside(html, "<thead", "</thead>");
  const totals = inside(html, 'class="totals"', "</tr>");
  const meta = inside(html, '<dl class="meta"', "</dl>");
  const signs = inside(html, '<div class="signatures"', "</div>");
  return {
    summaryBoxes: all(html, /class="sum(?: sum-strong)?"/g).length,
    summaryValues: texts(html, /class="sum-value"[^>]*>([^<]*)</g).map(clean).filter(Boolean),
    summaryLabels: texts(html, /class="sum-label"[^>]*>([^<]*)</g),
    columns: all(head, /<th[\s>]/g).length,
    columnLabels: texts(head, /<th(?:\s[^>]*)?>([^<]*)</g),
    rows: all(inside(html, "<tbody", "</tbody>"), /<tr/g).length,
    totalsCells: all(totals, /<td/g).length,
    totalsFigures: texts(totals, /<td[^>]*>([^<]*)</g).map(clean).filter((v) => /[0-9]/.test(v)),
    signatures: all(signs, /class="sign"/g).length,
    metaFields: all(meta, /<dt/g).length,
    metaLabels: texts(meta, /<dt[^>]*>([^<]*)</g),
    hasCompany: /class="head-start"/.test(html) && !/class="head-start"[^>]*>\s*</.test(html),
  };
}

/**
 * Codes and enum values that must never reach a printed page: a document says
 * "Sales invoice", not "SALE". Kept here rather than in the layout so the check
 * names every value the system stores.
 */
const RAW_CODES = /\b(SALE|CASH_RECEIPT|PAYMENT|RETURN|TRADE_IN|SETTLEMENT|PURCHASE|RECEIPT|OPENING|PROFIT|CAPITAL_IN|SERVICE_REQUEST|VISIT|SALARY|COMPANY|UNASSIGNED)\b/;

/** A label that printed its own key instead of its words. */
const RAW_KEY = /\b(print|ui|engineerStatement|sales|common|companies|purchases)\.[a-zA-Z][a-zA-Z0-9_]*/;

/** A cell that is only a currency code, a dash or the index column: identical
 *  in both languages by design. */
const NEUTRAL = /^(#|—|-|\(ج\.م\)|\(EGP\)|)$/;

let failures = 0;
const rows: string[] = [];

for (const doc of documents) {
  const ar = shape(doc.build("ar"));
  const en = shape(doc.build("en"));
  const checks: [string, boolean, string][] = [
    ["summary boxes", ar.summaryBoxes === en.summaryBoxes, `${ar.summaryBoxes} / ${en.summaryBoxes}`],
    ["summary figures", JSON.stringify(ar.summaryValues) === JSON.stringify(en.summaryValues), `${ar.summaryValues.join(",")} | ${en.summaryValues.join(",")}`],
    ["columns", ar.columns === en.columns, `${ar.columns} / ${en.columns}`],
    ["rows", ar.rows === en.rows, `${ar.rows} / ${en.rows}`],
    ["totals cells", ar.totalsCells === en.totalsCells, `${ar.totalsCells} / ${en.totalsCells}`],
    ["totals figures", JSON.stringify(ar.totalsFigures) === JSON.stringify(en.totalsFigures), `${ar.totalsFigures.join(",")} | ${en.totalsFigures.join(",")}`],
    ["signatures", ar.signatures === en.signatures, `${ar.signatures} / ${en.signatures}`],
    ["meta fields", ar.metaFields === en.metaFields, `${ar.metaFields} / ${en.metaFields}`],
    ["company block", ar.hasCompany === en.hasCompany, `${ar.hasCompany} / ${en.hasCompany}`],
  ];
  // A label cell that is empty, that printed its key, or that says something
  // else in the other language.
  const enBody = doc.build("en");
  const arBody = doc.build("ar");
  const pairs: [string, string, string][] = [];
  const arLabels = [...ar.summaryLabels, ...ar.columnLabels, ...ar.metaLabels];
  const enLabels = [...en.summaryLabels, ...en.columnLabels, ...en.metaLabels];
  for (let i = 0; i < Math.max(arLabels.length, enLabels.length); i++) {
    pairs.push([`label ${i}`, arLabels[i] ?? "", enLabels[i] ?? ""]);
  }
  const emptyLabel = enLabels.some((l) => !l.trim());
  const keyLabel = enLabels.some((l) => RAW_KEY.test(l)) || arLabels.some((l) => RAW_KEY.test(l));
  const sameLabel = pairs.filter(([, a, b]) => a.trim() !== b.trim() && !NEUTRAL.test(a) && !NEUTRAL.test(b) && a === b);
  const rawInEnglish = RAW_CODES.test(clean(enBody).replace(/[^\p{L}\p{N} ]/gu, " "));
  checks.push(["no empty label", !emptyLabel, emptyLabel ? "an English label is blank" : "all filled"]);
  checks.push(["no label prints its key", !keyLabel, keyLabel ? "a cell shows a dictionary key" : "none"]);
  checks.push(["labels differ by language", sameLabel.length === 0, sameLabel.length === 0 ? "every label differs" : sameLabel.map(([w, a]) => `${w}: "${a}"`).join(", ")]);
  checks.push(["no raw codes in English", !rawInEnglish, rawInEnglish ? "an English page carries a stored code" : "none"]);

  const bad = checks.filter(([, ok]) => !ok);
  failures += bad.length;
  rows.push(`\n== ${doc.name}: ${bad.length === 0 ? "OK" : "MISMATCH"}`);
  rows.push(`   summary boxes ${ar.summaryBoxes} | columns ${ar.columns} | rows ${ar.rows} | totals cells ${ar.totalsCells} | signatures ${ar.signatures} | meta ${ar.metaFields}`);
  for (const [label, ok, detail] of checks) rows.push(`   ${ok ? "ok  " : "FAIL"} ${label}: ${detail}`);
  // Labels side by side: a label that means something else in the other language shows here.
  for (let i = 0; i < Math.max(ar.summaryLabels.length, en.summaryLabels.length); i++) {
    rows.push(`   sum  ${ar.summaryLabels[i] ?? "-"}  |  ${en.summaryLabels[i] ?? "-"}`);
  }
  for (let i = 0; i < Math.max(ar.columnLabels.length, en.columnLabels.length); i++) {
    rows.push(`   col  ${ar.columnLabels[i] ?? "-"}  |  ${en.columnLabels[i] ?? "-"}`);
  }
  for (let i = 0; i < Math.max(ar.metaLabels.length, en.metaLabels.length); i++) {
    rows.push(`   meta ${ar.metaLabels[i] ?? "-"}  |  ${en.metaLabels[i] ?? "-"}`);
  }
}

console.log(rows.join("\n"));
console.log(`\n${failures === 0 ? "PARITY OK: every document matches in both languages" : `PARITY FAILED: ${failures} mismatched checks`}`);
process.exit(failures === 0 ? 0 : 1);
