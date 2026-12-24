"use client";

import { useCallback, useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { formatNumberAr } from "@/lib/format-number";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { useI18n } from "@/i18n/context";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Row {
  companyId: string;
  company: string;
  treasury: string;
  opening: number;
  incoming: number;
  outgoing: number;
  toShared: number;
  fromShared: number;
  closing: number;
  transfersToShared: { period: number; month: number; allTime: number };
  commitments: { investorProfit: number; payroll: number; expenses: number };
}

const PRESETS = ["thisMonth", "lastMonth", "thisYear", "all"] as const;
const LABEL: Record<string, string> = {
  thisMonth: "هذا الشهر",
  lastMonth: "الشهر الماضي",
  thisYear: "هذه السنة",
  all: "كل الفترات",
};

const money = (value: number) => `${formatNumberAr(value)} ج.م`;

export default function CompanyTreasuryReportPage() {
  const { t, locale } = useI18n();
  const [preset, setPreset] = useState<string>("thisMonth");
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [label, setLabel] = useState("");
  const [shared, setShared] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (preset !== "all") params.set("period", preset);
      const res = await fetch(`/api/reports/company-treasury?${params.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "تعذر تحميل التقرير");
      setRows(data.rows || []);
      setTotals(data.totals || {});
      setLabel(data.period?.label ?? "");
      setShared(data.sharedTreasuries || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ");
    } finally {
      setLoading(false);
    }
  }, [preset]);

  useEffect(() => {
    // Deferred a tick so the loader's state updates do not run inside the effect.
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const print = async () => {
    const headers = ["الشركة", "رصيد أول المدة", "وارد", "صادر", "تحويلات للخزنة الرئيسية", "تحويلات منها", "رصيد آخر المدة", "أرباح مستثمرين", "رواتب", "مصروفات"];
    const body = rows.map((row) => [
      row.company,
      formatNumberAr(row.opening),
      formatNumberAr(row.incoming),
      formatNumberAr(row.outgoing),
      formatNumberAr(row.toShared),
      formatNumberAr(row.fromShared),
      formatNumberAr(row.closing),
      formatNumberAr(row.commitments.investorProfit),
      formatNumberAr(row.commitments.payroll),
      formatNumberAr(row.commitments.expenses),
    ]);
    await printHtmlDocument(
      buildPrintTable("خزينة الشركات", headers, body, locale, [
        { label: "الفترة", value: label },
        { label: "عدد الصفوف المطبوعة", value: String(rows.length) },
      ]),
      "خزينة الشركات",
    );
  };

  return (
    <div className="space-y-4 p-4 sm:p-6" dir="rtl">
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${SECTION_THEME.companyTreasury.surface} ${SECTION_THEME.companyTreasury.border}`}>
        <div className="flex items-center gap-3">
          <SectionIcon section="companyTreasury" />
          <h1 className="text-xl font-bold text-slate-800">خزينة الشركة</h1>
          <p className="mt-1 text-xs text-slate-500">{label}</p>
        </div>
        <button onClick={() => void print()} className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100">
          <Printer size={15} /> {t("ui.print")}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        {PRESETS.map((key) => (
          <button key={key} onClick={() => setPreset(key)} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${preset === key ? "bg-blue-600 text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"}`}>
            {LABEL[key]}
          </button>
        ))}
        {shared.length > 0 && (
          <span className="ms-auto text-xs text-slate-500">
            {shared.map((s) => (/^الخز/.test(s.name) ? s.name : `الخزنة الرئيسية: ${s.name}`)).join("، ")}
          </span>
        )}
      </div>

      {error && <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {loading && <p className="text-sm text-slate-500">جارٍ التحميل…</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((row) => {
          const commitments = row.commitments.investorProfit + row.commitments.payroll + row.commitments.expenses;
          const gap = row.closing - commitments;
          return (
            <div key={row.companyId} className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/60 px-4 py-2">
                <h2 className="text-sm font-bold text-slate-800">{row.company}</h2>
                <span className="text-xs text-slate-500">{row.treasury || "—"}</span>
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {[
                    ["رصيد أول المدة", row.opening],
                    ["وارد", row.incoming],
                    ["صادر", row.outgoing],
                    ["تحويلات خارجة للخزنة الرئيسية", row.toShared],
                    ["تحويلات داخلة من الخزنة الرئيسية", row.fromShared],
                    ["رصيد آخر المدة", row.closing],
                  ].map(([labelText, value]) => (
                    <tr key={String(labelText)} className="border-t border-slate-100">
                      <td className="px-4 py-1.5 text-slate-600">{labelText}</td>
                      <td className="px-4 py-1.5 text-left font-medium tabular-nums text-slate-800">{money(Number(value))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="border-t border-slate-100 bg-slate-50/40 px-4 py-2">
                <p className="mb-1 text-xs font-semibold text-slate-700">الالتزامات الشهرية</p>
                <div className="grid grid-cols-3 gap-2 text-xs text-slate-600">
                  <span>أرباح مستثمرين: <span className="font-bold tabular-nums">{formatNumberAr(row.commitments.investorProfit)}</span></span>
                  <span>رواتب: <span className="font-bold tabular-nums">{formatNumberAr(row.commitments.payroll)}</span></span>
                  <span>مصروفات: <span className="font-bold tabular-nums">{formatNumberAr(row.commitments.expenses)}</span></span>
                </div>
                <p className={`mt-2 rounded-lg px-2 py-1 text-xs font-semibold ${gap >= 0 ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>
                  رصيد الخزينة − الالتزامات = {money(gap)}
                </p>
              </div>
            </div>
          );
        })}
      </div>

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-3 py-2 text-right font-medium">الشركة</th>
                <th className="px-3 py-2 text-left font-medium">أول المدة</th>
                <th className="px-3 py-2 text-left font-medium">وارد</th>
                <th className="px-3 py-2 text-left font-medium">صادر</th>
                <th className="px-3 py-2 text-left font-medium">للخزنة الرئيسية</th>
                <th className="px-3 py-2 text-left font-medium">آخر المدة</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
              {rows.map((row, index) => (
                <tr key={row.companyId} className={index % 2 === 1 ? "bg-slate-50/50" : ""}>
                  <td className="px-3 py-2 text-right text-slate-800">{row.company}</td>
                  <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(row.opening)}</td>
                  <td className="px-3 py-2 text-left tabular-nums text-emerald-700">{formatNumberAr(row.incoming)}</td>
                  <td className="px-3 py-2 text-left tabular-nums text-rose-700">{formatNumberAr(row.outgoing)}</td>
                  <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(row.toShared)}</td>
                  <td className="px-3 py-2 text-left font-semibold tabular-nums">{formatNumberAr(row.closing)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-100 font-bold text-slate-900">
                <td className="px-3 py-2">الإجمالي</td>
                <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(totals.opening ?? 0)}</td>
                <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(totals.incoming ?? 0)}</td>
                <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(totals.outgoing ?? 0)}</td>
                <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(totals.toShared ?? 0)}</td>
                <td className="px-3 py-2 text-left tabular-nums">{formatNumberAr(totals.closing ?? 0)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
