"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, Printer, X } from "lucide-react";
import { exportRowsToXlsx } from "@/lib/xlsx";
import { useToast } from "@/components/UIProvider";
import { printHtmlDocument } from "@/lib/print-document";
import { esc as escapeHtml } from "@/lib/html-escape";
import { UNASSIGNED_PART_KEY, type CustomerStatement, type StatementPart } from "@/lib/statement-parts";
import { formatNumberAr } from "@/lib/format-number";

const TYPE_AR: Record<string, string> = {
  SALE: "فاتورة",
  CASH_RECEIPT: "تحصيل نقدي",
  PAYMENT: "دفعة",
  RETURN: "مرتجع",
  TRADE_IN: "استبدال",
  SETTLEMENT: "تسوية",
};

const money = (n: number) => formatNumberAr(n, { maximumFractionDigits: 2 });
const dateText = (v: string) => new Date(v).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" });

const partLabel = (part: StatementPart) =>
  part.kind === "UNASSIGNED" ? "بدون شركة" : part.companyName ?? "شركة";

interface Props {
  customerId: string;
  customerName: string;
  onClose: () => void;
}

export default function CustomerStatementModal({ customerId, customerName, onClose }: Props) {
  const [data, setData] = useState<CustomerStatement | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [error, setError] = useState("");
  const { error: toastError } = useToast();
  // Empty = «كل الشركات». Otherwise the company ids (or __unassigned__) the
  // accountant narrowed the statement to.
  const [selected, setSelected] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const query = selected.length > 0 ? `?companies=${encodeURIComponent(selected.join(","))}` : "";
    fetch(`/api/customers/${encodeURIComponent(customerId)}/statement${query}`)
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error || "تعذر تحميل كشف الحساب");
        return json as CustomerStatement;
      })
      .then((json) => {
        if (cancelled) return;
        setData(json);
        setStatus("loaded");
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "تعذر تحميل كشف الحساب");
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [customerId, selected]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) setPickerOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [pickerOpen]);

  // Every company the customer has movements on. The API always returns the
  // whole account in `parts`, so the options stay put while a filter is applied.
  const companyOptions = useMemo(
    () => (data?.parts ?? []).filter((part) => part.kind === "COMPANY"),
    [data],
  );
  const hasUnassigned = useMemo(
    () => (data?.parts ?? []).some((part) => part.kind === "UNASSIGNED"),
    [data],
  );
  const companyParts = useMemo(
    () => (data?.parts ?? []).filter((part) => part.kind !== "OPENING"),
    [data],
  );

  const selectionLabel = () => {
    if (selected.length === 0) return "كل الشركات";
    if (selected.length === 1) {
      const id = selected[0];
      if (id === UNASSIGNED_PART_KEY) return "بدون شركة";
      return companyOptions.find((part) => part.companyId === id)?.companyName ?? "شركة واحدة";
    }
    return `${selected.length} شركات`;
  };

  const toggleCompany = (id: string) => {
    setStatus("loading");
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  };

  const exportCsv = () => {
    if (!data) return;
    const rows = data.rows.map((r) => [
      dateText(r.date),
      TYPE_AR[r.type] ?? r.type,
      r.ref ?? "",
      r.description ?? "",
      String(r.debit),
      String(r.credit),
      String(r.balance),
    ]);
    exportRowsToXlsx(
      `statement-${customerName}-${new Date().toISOString().slice(0, 10)}`,
      ["التاريخ", "النوع", "الرقم", "البيان", "مدين", "دائن", "الرصيد"],
      rows,
      // The date column is a real date in the file, not a string that looks
      // like one, so Excel sorts and filters it as a date.
      { columnTypes: ["date", "text", "text", "text", "number", "number", "number"] },
    );
  };

  const print = () => {
    if (!data) return;
    const scope = selected.length > 0 ? ` — ${selectionLabel()}` : "";
    const body = data.rows
      .map(
        (r) =>
          `<tr><td>${escapeHtml(dateText(r.date))}</td><td>${escapeHtml(TYPE_AR[r.type] ?? r.type)}</td><td>${escapeHtml(r.ref ?? "")}</td><td>${escapeHtml(r.description ?? "")}</td><td>${r.debit > 0 ? money(r.debit) : "—"}</td><td>${r.credit > 0 ? money(r.credit) : "—"}</td><td>${money(r.balance)}</td></tr>`,
      )
      .join("");
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>كشف حساب ${escapeHtml(customerName)}</title><style>body{font-family:Tahoma,Arial,sans-serif;padding:24px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #ccc;padding:6px;text-align:right}th{background:#f3f4f6}h1{font-size:20px}</style></head><body><h1>كشف حساب: ${escapeHtml(customerName)}${escapeHtml(scope)}</h1><p>إجمالي الفواتير: ${money(data.totalBilled)} | المسدد: ${money(data.totalPaid)} | الصافي: ${money(data.closingBalance)}</p>${data.cardDifference !== 0 ? `<p style="color:#92400e">فرق بين الكشف ورصيد بطاقة العميل: ${money(Math.abs(data.cardDifference))}</p>` : ""}<table><thead><tr><th>التاريخ</th><th>النوع</th><th>الرقم</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
    // One print path for every statement and invoice: a hidden frame that is
    // removed after printing, so no empty tab is left behind.
    void printHtmlDocument(html, `كشف حساب ${customerName}`).catch(() => toastError("تعذر فتح الطباعة"));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div dir="rtl" className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 p-4">
          <h2 className="text-lg font-bold text-slate-900">كشف حساب: {customerName}</h2>
          <div className="flex items-center gap-2">
            <div className="relative" ref={pickerRef}>
              <button
                type="button"
                onClick={() => setPickerOpen((open) => !open)}
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                aria-label="تصفية كشف الحساب حسب الشركة"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {selectionLabel()}
                <ChevronDown size={14} />
              </button>
              {pickerOpen && (
                <div role="listbox" className="absolute end-0 z-10 mt-1 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setStatus("loading");
                      setSelected([]);
                      setPickerOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs ${
                      selected.length === 0 ? "bg-blue-50 font-semibold text-blue-700" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    كل الشركات
                  </button>
                  <div className="my-1 border-t border-slate-100" />
                  {companyOptions.map((part) => {
                    const id = part.companyId as string;
                    const checked = selected.includes(id);
                    return (
                      <label key={part.key} className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
                        <span className="flex items-center gap-2">
                          <input type="checkbox" checked={checked} onChange={() => toggleCompany(id)} />
                          {partLabel(part)}
                        </span>
                        <span className={part.closingBalance > 0 ? "text-red-600" : "text-slate-500"}>{money(part.closingBalance)}</span>
                      </label>
                    );
                  })}
                  {hasUnassigned && (
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selected.includes(UNASSIGNED_PART_KEY)}
                          onChange={() => toggleCompany(UNASSIGNED_PART_KEY)}
                        />
                        بدون شركة
                      </span>
                    </label>
                  )}
                  {companyOptions.length === 0 && !hasUnassigned && (
                    <p className="px-2 py-1.5 text-xs text-slate-500">لا توجد شركات على حساب هذا العميل.</p>
                  )}
                </div>
              )}
            </div>
            <button onClick={print} disabled={!data} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <Printer size={14} /> طباعة
            </button>
            <button onClick={exportCsv} disabled={!data} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              <Download size={14} /> تصدير
            </button>
            <button onClick={onClose} aria-label="إغلاق" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
              <X size={18} />
            </button>
          </div>
        </div>
        <div className="max-h-[75vh] overflow-y-auto">
          {status === "loading" && <p className="p-10 text-center text-sm text-slate-500">جاري التحميل...</p>}
          {status === "error" && <p className="p-10 text-center text-sm text-red-600">{error}</p>}
          {status === "loaded" && data && (
            <>
              <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                <Stat label="إجمالي الفواتير" value={money(data.totalBilled)} tone="text-blue-700" />
                <Stat label="المسدد" value={money(data.totalPaid)} tone="text-green-700" />
                <Stat label={data.closingBalance < 0 ? "رصيد دائن" : "الصافي (المديونية)"} value={money(data.closingBalance < 0 ? data.creditBalance : data.closingBalance)} tone={data.closingBalance > 0 ? "text-red-600" : "text-green-700"} />
                {data.cardDifference !== 0 && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    فرق بين الكشف ورصيد بطاقة العميل: <span className="font-semibold">{money(Math.abs(data.cardDifference))}</span>
                    {data.cardDifference > 0
                      ? " — الحركات بتقول إن عليه أكتر من اللي البطاقة بتقوله."
                      : " — البطاقة بتقول إن عليه أكتر من اللي الحركات بتثبته."}
                  </div>
                )}
                <Stat label="عدد الحركات" value={formatNumberAr(data.rows.length)} tone="text-slate-700" />
              </div>
              {companyParts.length > 1 && (
                <div className="mx-4 mb-3 rounded-xl border border-slate-200">
                  <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                    <p className="text-xs font-semibold text-slate-600">توزيع الرصيد على الشركات</p>
                    <p className="text-xs text-slate-500">
                      الإجمالي: {money(companyParts.reduce((sum, part) => sum + part.closingBalance, 0) + data.unallocatedOpening)}
                    </p>
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-slate-100">
                      {companyParts.map((part) => {
                        const active = selected.length === 0 || selected.includes(part.companyId ?? UNASSIGNED_PART_KEY);
                        return (
                          <tr key={part.key} className={active ? "" : "opacity-40"}>
                            <td className="px-3 py-1.5 text-slate-700">{partLabel(part)}</td>
                            <td className="px-3 py-1.5 text-slate-500">{part.rowCount} حركة</td>
                            <td className={`px-3 py-1.5 text-end font-semibold ${part.closingBalance > 0 ? "text-red-600" : "text-green-700"}`}>
                              {money(part.closingBalance)}
                            </td>
                          </tr>
                        );
                      })}
                      {data.unallocatedOpening !== 0 && (
                        <tr>
                          <td className="px-3 py-1.5 text-slate-700">رصيد افتتاحي غير موزّع</td>
                          <td className="px-3 py-1.5 text-slate-500">—</td>
                          <td className="px-3 py-1.5 text-end font-semibold text-slate-700">{money(data.unallocatedOpening)}</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
              {selected.length > 0 && data.unallocatedOpening !== 0 && (
                <p className="mx-4 mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  يوجد رصيد افتتاحي غير موزّع على الشركات بمقدار {money(data.unallocatedOpening)} ج.م. يظهر في «كل الشركات» فقط
                  لأنه غير مرتبط بأي شركة.
                </p>
              )}
              {data.rows.length === 0 ? (
                <p className="border-t border-slate-200 p-10 text-center text-sm text-slate-500">لا توجد حركات على حساب هذا العميل حتى الآن.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-gray-50">
                      <tr>
                        {["التاريخ", "النوع", "الرقم", "البيان", "مدين", "دائن", "الرصيد"].map((h) => (
                          <th key={h} className="px-3 py-2 text-start text-xs font-medium text-gray-500">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200">
                      {data.rows.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 whitespace-nowrap">{dateText(r.date)}</td>
                          <td className="px-3 py-2">{TYPE_AR[r.type] ?? r.type}</td>
                          <td className="px-3 py-2" dir="ltr">{r.ref ?? "—"}</td>
                          <td className="px-3 py-2 text-xs text-gray-600">{r.description ?? ""}</td>
                          <td className="px-3 py-2 text-blue-700">{r.debit > 0 ? money(r.debit) : "—"}</td>
                          <td className="px-3 py-2 text-green-700">{r.credit > 0 ? money(r.credit) : "—"}</td>
                          <td className="px-3 py-2 font-semibold">{money(r.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className={`mt-1 text-lg font-bold ${tone}`}>{value}</p>
    </div>
  );
}
