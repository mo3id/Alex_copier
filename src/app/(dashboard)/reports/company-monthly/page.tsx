"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Printer } from "lucide-react";
import { formatNumberAr } from "@/lib/format-number";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { exportRowsToCsv } from "@/lib/csv";
import { useI18n } from "@/i18n/context";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

/**
 * One company, one month, on one sheet.
 *
 * The owner asks the same question at every month end: what came into this
 * company's box, what went out, what did it spend and on what, what profit did
 * it make, and how much cash did it send up to the shared box. The figures are
 * not recalculated here — the income statement comes from the company report
 * and the cash movement from the company-treasury report, so this page can
 * never disagree with the screens it summarises.
 */

interface Company {
  id: string;
  name: string;
  nameAr?: string | null;
}

interface CompanyReport {
  incomeStatement?: {
    salesRevenue: number;
    salesTax: number;
    costOfGoodsSold: number;
    grossProfit: number;
    expenses: number;
    payrollCost: number;
    netProfit: number;
    salesReturns: number;
    purchaseReturns: number;
  };
  expenses?: { total: number; byCategory: Record<string, number> };
}

interface TreasuryRow {
  opening: number;
  incoming: number;
  outgoing: number;
  toShared: number;
  fromShared: number;
  closing: number;
}

const money = (value: number) => `${formatNumberAr(Math.round(value * 100) / 100)} ج.م`;

const MONTH_NAMES_AR = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

/** This month in Cairo, as the browser shows it. */
function currentMonth(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function monthBounds(month: string): { from: string; to: string } {
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, "0")}`,
  };
}

export default function CompanyMonthlyReportPage() {
  const { t, locale } = useI18n();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [month, setMonth] = useState(currentMonth());
  const [report, setReport] = useState<CompanyReport | null>(null);
  const [treasury, setTreasury] = useState<TreasuryRow | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/companies", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (cancelled || !Array.isArray(data)) return;
        setCompanies(data);
        setCompanyId((current) => current || data[0]?.id || "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(async () => {
    if (!companyId || !month) return;
    setLoading(true);
    setError("");
    try {
      const { from, to } = monthBounds(month);
      const [reportRes, treasuryRes] = await Promise.all([
        fetch(`/api/companies/${companyId}/report?from=${from}&to=${to}`, { cache: "no-store" }),
        fetch(`/api/reports/company-treasury?companyId=${companyId}&from=${from}&to=${to}`, { cache: "no-store" }),
      ]);
      const reportData = await reportRes.json();
      if (!reportRes.ok) throw new Error(reportData.error || "تعذر تحميل تقرير الشركة");
      const treasuryData = await treasuryRes.json().catch(() => ({}));
      setReport(reportData);
      setTreasury(Array.isArray(treasuryData.rows) ? treasuryData.rows[0] ?? null : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
      setReport(null);
      setTreasury(null);
    } finally {
      setLoading(false);
    }
  }, [companyId, month]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const company = companies.find((c) => c.id === companyId);
  const companyName = company ? company.nameAr || company.name : "";
  const monthLabel = useMemo(() => {
    const [year, monthNumber] = month.split("-").map(Number);
    return `${MONTH_NAMES_AR[(monthNumber || 1) - 1]} ${year}`;
  }, [month]);

  const income = report?.incomeStatement;
  const expenseLines = useMemo(() => {
    const source = report?.expenses?.byCategory ?? {};
    return Object.entries(source)
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);
  }, [report]);

  const cashRows: [string, number][] = treasury
    ? [
        ["رصيد أول المدة", treasury.opening],
        ["إجمالي الداخل", treasury.incoming],
        ["إجمالي الخارج", treasury.outgoing],
        ["تحويلات للخزنة الرئيسية", treasury.toShared],
        ["تحويلات من الخزنة الرئيسية", treasury.fromShared],
        ["رصيد آخر المدة", treasury.closing],
      ]
    : [];

  const profitRows: [string, number][] = income
    ? [
        ["إيرادات المبيعات (بدون ضريبة)", income.salesRevenue],
        ["مرتجعات المبيعات", income.salesReturns],
        ["تكلفة البضاعة المباعة", income.costOfGoodsSold],
        ["الربح الإجمالي", income.grossProfit],
        ["المصروفات التشغيلية", income.expenses],
        ["الرواتب", income.payrollCost],
        ["صافي الربح", income.netProfit],
      ]
    : [];

  const print = async () => {
    const cashHeaders = ["البند", "المبلغ"];
    const cashBody = cashRows.map(([label, value]) => [label, formatNumberAr(value)]);
    const profitHeaders = ["البند", "المبلغ"];
    const profitBody = profitRows.map(([label, value]) => [label, formatNumberAr(value)]);
    const expenseHeaders = ["بند المصروف", "المبلغ"];
    const expenseBody = expenseLines.map((line) => [line.category, formatNumberAr(line.amount)]);
    const meta = [
      { label: "الشركة", value: companyName || "—" },
      { label: "الشهر", value: monthLabel },
    ];
    const html = [
      buildPrintTable(`حركة الخزينة — ${monthLabel}`, cashHeaders, cashBody, locale, meta),
      buildPrintTable("قائمة الدخل", profitHeaders, profitBody, locale),
      buildPrintTable("المصروفات بالتصنيف", expenseHeaders, expenseBody, locale),
    ].join("");
    await printHtmlDocument(html, `تقرير ${companyName} ${monthLabel}`);
  };

  const exportCsv = () => {
    // No header row here: `exportRowsToCsv` writes the headers it is given, so
    // repeating them as the first data row put the same line in the file twice.
    const rows: string[][] = [
      ...cashRows.map(([label, value]) => ["حركة الخزينة", label, String(Math.round(value * 100) / 100)]),
      ...profitRows.map(([label, value]) => ["قائمة الدخل", label, String(Math.round(value * 100) / 100)]),
      ...expenseLines.map((line) => ["المصروفات", line.category, String(Math.round(line.amount * 100) / 100)]),
    ];
    exportRowsToCsv(`تقرير-${companyName}-${month}`, ["القسم", "البند", "المبلغ"], rows);
  };

  return (
    <div className="space-y-4 p-4 sm:p-6" dir="rtl">
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${SECTION_THEME.companyTreasury.surface} ${SECTION_THEME.companyTreasury.border}`}>
        <div className="flex items-center gap-3">
          <SectionIcon section="companyTreasury" />
          <h1 className="text-xl font-bold text-slate-800">التقرير الشهري للشركة</h1>
          <p className="mt-1 text-xs text-slate-500">
            {companyName ? `${companyName} — ${monthLabel}` : "اختر الشركة والشهر"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void print()}
            disabled={!report}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
          >
            <Printer size={15} /> {t("ui.print")}
          </button>
          <button
            onClick={exportCsv}
            disabled={!report}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            <Download size={15} /> {t("ui.export")}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-3">
        <label className="text-xs font-medium text-slate-600">
          الشركة
          <select
            value={companyId}
            onChange={(event) => setCompanyId(event.target.value)}
            className="mt-1 block w-56 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"
          >
            <option value="">اختر الشركة…</option>
            {companies.map((item) => (
              <option key={item.id} value={item.id}>
                {item.nameAr || item.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-600">
          الشهر
          <input
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
            className="mt-1 block w-44 rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800"
          />
        </label>
      </div>

      {error && <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {loading && <p className="text-sm text-slate-500">جارٍ التحميل…</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white">
          <h2 className="border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-sm font-bold text-slate-800">
            حركة الخزينة — {monthLabel}
          </h2>
          <table className="w-full text-sm">
            <tbody>
              {cashRows.map(([label, value]) => (
                <tr key={label} className="border-t border-slate-100">
                  <td className="px-4 py-2 text-slate-600">{label}</td>
                  <td className="px-4 py-2 text-end font-medium text-slate-800">{money(value)}</td>
                </tr>
              ))}
              {!cashRows.length && (
                <tr>
                  <td className="px-4 py-3 text-slate-500" colSpan={2}>
                    لا توجد بيانات لهذا الشهر.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white">
          <h2 className="border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-sm font-bold text-slate-800">قائمة الدخل</h2>
          <table className="w-full text-sm">
            <tbody>
              {profitRows.map(([label, value]) => (
                <tr key={label} className={`border-t border-slate-100 ${label === "صافي الربح" ? "bg-slate-50/60 font-bold" : ""}`}>
                  <td className="px-4 py-2 text-slate-600">{label}</td>
                  <td className="px-4 py-2 text-end font-medium text-slate-800">{money(value)}</td>
                </tr>
              ))}
              {!profitRows.length && (
                <tr>
                  <td className="px-4 py-3 text-slate-500" colSpan={2}>
                    لا توجد بيانات لهذا الشهر.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white">
        <h2 className="border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-sm font-bold text-slate-800">المصروفات بالتصنيف</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-50/40 text-xs text-slate-500">
              <th className="px-4 py-2 text-start font-medium">بند المصروف</th>
              <th className="px-4 py-2 text-end font-medium">المبلغ</th>
            </tr>
          </thead>
          <tbody>
            {expenseLines.map((line) => (
              <tr key={line.category} className="border-t border-slate-100">
                <td className="px-4 py-2 text-slate-600">{line.category}</td>
                <td className="px-4 py-2 text-end font-medium text-slate-800">{money(line.amount)}</td>
              </tr>
            ))}
            {!expenseLines.length && (
              <tr>
                <td className="px-4 py-3 text-slate-500" colSpan={2}>
                  لا توجد مصروفات مسجلة في هذا الشهر.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
