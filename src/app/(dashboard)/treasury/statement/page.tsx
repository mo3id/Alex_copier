"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import ExportButton from "@/components/ExportButton";
import { useI18n } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import { formatNumberAr } from "@/lib/format-number";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { SectionIcon } from "@/components/design/PageSurface";
import DateField from "@/components/DateField";

interface TreasuryOption {
  id: string;
  name: string;
  companyId: string | null;
}

interface StatementLine {
  id: string;
  date: string;
  kind: string;
  voucherNumber: string;
  description: string;
  party: string;
  in: number;
  out: number;
  balance: number;
  reversed: boolean;
  isReversal: boolean;
}

interface StatementData {
  treasury: { id: string; name: string; code: string; type: string; currency: string; company: string };
  from: string | null;
  to: string | null;
  opening: number;
  lines: StatementLine[];
  totals: { in: number; out: number; net: number; closing: number; count: number; reversedIn?: number; reversedOut?: number };
  treasuryBalance: number;
}

const PRESETS = ["today", "yesterday", "last7", "thisMonth", "lastMonth", "thisYear", "all", "custom"] as const;
type Preset = (typeof PRESETS)[number];

const LABEL: Record<Preset, string> = {
  today: "اليوم",
  yesterday: "أمس",
  last7: "آخر 7 أيام",
  thisMonth: "هذا الشهر",
  lastMonth: "الشهر الماضي",
  thisYear: "هذه السنة",
  all: "كل الفترات",
  custom: "مخصص",
};

/** Cairo dates, because the books are kept in Cairo time whatever the browser says. */
const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

const shiftDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

function rangeFor(preset: Preset, customFrom: string, customTo: string): { from: string; to: string } {
  const today = cairoToday();
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const day = shiftDays(today, -1);
      return { from: day, to: day };
    }
    case "last7":
      return { from: shiftDays(today, -6), to: today };
    case "thisMonth":
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case "lastMonth": {
      const firstOfThis = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
      firstOfThis.setUTCMonth(firstOfThis.getUTCMonth() - 1);
      const start = firstOfThis.toISOString().slice(0, 10);
      const end = shiftDays(`${today.slice(0, 7)}-01`, -1);
      return { from: start, to: end };
    }
    case "thisYear":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case "custom":
      return { from: customFrom || today, to: customTo || today };
    default:
      return { from: "", to: "" };
  }
}

export default function TreasuryStatementPage() {
  const { t, locale } = useI18n();
  const [treasuries, setTreasuries] = useState<TreasuryOption[]>([]);
  const [treasuryId, setTreasuryId] = useState("");
  // The statement can run to hundreds of lines; the table pages at 10 like
  // every other table, while print and export still take the whole period.
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const [preset, setPreset] = useState<Preset>("thisMonth");
  const [customFrom, setCustomFrom] = useState(cairoToday());
  const [customTo, setCustomTo] = useState(cairoToday());
  const [data, setData] = useState<StatementData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/treasury", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => {
        const list = Array.isArray(rows) ? rows : (rows?.treasuries ?? []);
        setTreasuries(list);
        if (list.length > 0 && !treasuryId) setTreasuryId(list[0].id);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const range = useMemo(() => rangeFor(preset, customFrom, customTo), [preset, customFrom, customTo]);

  const load = useCallback(async () => {
    if (!treasuryId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ treasuryId });
      if (range.from) params.set("from", range.from);
      if (range.to) params.set("to", range.to);
      const res = await fetch(`/api/reports/treasury-statement?${params.toString()}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body?.error || "تعذر تحميل الكشف");
        setData(null);
        return;
      }
      setData(body as StatementData);
    } catch {
      setError("تعذر تحميل الكشف");
    } finally {
      setLoading(false);
    }
  }, [treasuryId, range.from, range.to]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  const money = (value: number) => `${formatNumberAr(value)} ج.م`;
  const periodLabel = preset === "all" ? "كل الفترات" : `${range.from || "—"} ← ${range.to || "—"}`;

  const headers = ["التاريخ", "النوع", "البيان", "الجهة", "المرجع", "وارد", "منصرف", "الرصيد بعد الحركة"];
  const body = () =>
    (data?.lines ?? []).map((line) => [
      new Date(line.date).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }),
      line.kind,
      `${line.description}${line.isReversal ? " (عكس قيد)" : line.reversed ? " (معكوس)" : ""}`,
      line.party || "—",
      line.voucherNumber,
      line.in ? formatNumberAr(line.in) : "—",
      line.out ? formatNumberAr(line.out) : "—",
      formatNumberAr(line.balance),
    ]);

  const print = async () => {
    if (!data) return;
    await printHtmlDocument(
      buildPrintTable("كشف حساب الخزنة", headers, body(), locale, [
        { label: "الخزنة", value: data.treasury.name },
        { label: "الشركة", value: data.treasury.company },
        { label: "الفترة", value: periodLabel },
        { label: "رصيد أول المدة", value: money(data.opening) },
        { label: "إجمالي وارد", value: money(data.totals.in) },
        { label: "إجمالي منصرف", value: money(data.totals.out) },
        { label: "رصيد آخر المدة", value: money(data.totals.closing) },
      ]),
      "كشف حساب الخزنة",
    );
  };

  const totalLines = data?.lines.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalLines / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  return (
    <div className="space-y-4 p-4 sm:p-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2"><SectionIcon section="cash" size="sm" />كشف حساب الخزنة</h1>
          <p className="mt-1 text-xs text-slate-500">{periodLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* A plain link to the server-rendered statement: the browser opens
              the page and the page prints itself. */}
          <a
            href={treasuryId ? `/print/statement/treasury/${encodeURIComponent(treasuryId)}?lang=${locale === "en" ? "en" : "ar"}${range.from ? `&from=${range.from}` : ""}${range.to ? `&to=${range.to}` : ""}` : undefined}
            target="_blank"
            rel="noopener"
            aria-disabled={!data || !treasuryId}
            onClick={(e) => { if (!data || !treasuryId) e.preventDefault(); }}
            className={`inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 ${!data || !treasuryId ? "pointer-events-none opacity-50" : ""}`}
          >
            <Printer size={15} /> {t("common.print")}
          </a>
          <ExportButton
            filename="treasury-statement"
            disabled={!data || data.lines.length === 0}
            getExport={() => ({ headers, rows: body() })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        <select
          value={treasuryId}
          onChange={(event) => setTreasuryId(event.target.value)}
          className="w-full max-w-[18rem] rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
        >
          {treasuries.map((treasury) => (
            <option key={treasury.id} value={treasury.id}>
              {treasury.name}
            </option>
          ))}
        </select>
        {PRESETS.map((key) => (
          <button
            key={key}
            onClick={() => setPreset(key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${preset === key ? "bg-blue-600 text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"}`}
          >
            {LABEL[key]}
          </button>
        ))}
        {preset === "custom" && (
          <span className="flex items-center gap-2 text-xs">
            <DateField value={customFrom} onChange={(iso) => setCustomFrom(iso)} className="rounded-lg border border-slate-300 px-2 py-1" />
            <DateField value={customTo} onChange={(iso) => setCustomTo(iso)} className="rounded-lg border border-slate-300 px-2 py-1" />
          </span>
        )}
      </div>

      {error && <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
      {loading && <p className="text-sm text-slate-500">جارٍ التحميل…</p>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["رصيد أول المدة", data.opening],
              ["إجمالي وارد", data.totals.in],
              ["إجمالي منصرف", data.totals.out],
              ["رصيد آخر المدة", data.totals.closing],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-3">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="mt-1 text-lg font-bold tabular-nums text-slate-800">{money(Number(value))}</p>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-xs text-slate-600">
              الخزنة: <span className="font-semibold">{data.treasury.name}</span> · الشركة:{" "}
              <span className="font-semibold">{data.treasury.company}</span> · الحركات:{" "}
              <span className="font-semibold">{formatNumberAr(data.totals.count)}</span>
            </p>
            <p className={`mt-1 text-xs font-semibold ${Math.round(data.totals.closing) === Math.round(data.treasuryBalance) ? "text-emerald-700" : "text-red-700"}`}>
              رصيد آخر المدة {money(data.totals.closing)} — رصيد الخزينة الفعلي {money(data.treasuryBalance)}
              {Math.round(data.totals.closing) === Math.round(data.treasuryBalance) ? " ✓ مطابق" : " ✗ فرق"}
            </p>
            {((data.totals.reversedIn ?? 0) > 0 || (data.totals.reversedOut ?? 0) > 0) && (
              <p className="mt-1 text-xs text-slate-600">
                منها عكس/تعديل: داخل <span className="font-semibold">{money(data.totals.reversedIn ?? 0)}</span> · خارج{" "}
                <span className="font-semibold">{money(data.totals.reversedOut ?? 0)}</span> — الأرقام الملخّصة في التقارير
                التانية بتستبعد السند وعكسه، فبتقرا صفر لما الاتنين يتقاصّوا.
              </p>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600">
                <tr>
                  {headers.map((header) => (
                    <th key={header} className="px-3 py-2 text-right font-medium" style={{ whiteSpace: "nowrap" }}>
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.lines.length === 0 ? (
                  <tr>
                    <td colSpan={headers.length} className="px-3 py-6 text-center text-sm text-slate-500">
                      لا توجد حركات في الفترة المختارة
                    </td>
                  </tr>
                ) : (
                  data.lines.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE).map((line) => (
                    <tr key={line.id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 tabular-nums text-slate-700" style={{ whiteSpace: "nowrap" }}>
                        {new Date(line.date).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-slate-700">{line.kind}</td>
                      <td className="px-3 py-1.5 text-slate-700">
                        {line.description}
                        {line.isReversal && <span className="ms-1 text-[10px] font-semibold text-amber-700">(عكس)</span>}
                        {line.reversed && <span className="ms-1 text-[10px] font-semibold text-rose-700">(معكوس)</span>}
                      </td>
                      <td className="px-3 py-1.5 text-slate-700">{line.party || "—"}</td>
                      <td className="px-3 py-1.5 font-mono text-xs text-slate-600" style={{ whiteSpace: "nowrap" }} dir="ltr">{line.voucherNumber}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-left tabular-nums text-emerald-700">{line.in ? formatNumberAr(line.in) : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-left tabular-nums text-rose-700">{line.out ? formatNumberAr(line.out) : "—"}</td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-left font-semibold tabular-nums text-slate-800">{formatNumberAr(line.balance)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            totalPages={totalPages}
            onPageChange={setPage}
            totalItems={totalLines}
            pageSize={PAGE_SIZE}
            showSummaryWhenSinglePage
          />
        </>
      )}
    </div>
  );
}
