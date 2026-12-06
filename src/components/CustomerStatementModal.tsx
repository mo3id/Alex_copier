"use client";

import { useEffect, useState } from "react";
import { Download, Printer, X } from "lucide-react";
import { exportRowsToXlsx } from "@/lib/xlsx";
import { esc as escapeHtml } from "@/lib/html-escape";
import type { CustomerStatement } from "@/lib/customer-statement";

const TYPE_AR: Record<string, string> = {
  SALE: "فاتورة",
  PAYMENT: "دفعة",
  RETURN: "مرتجع",
  TRADE_IN: "استبدال",
  SETTLEMENT: "تسوية",
};

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const dateText = (v: string) => new Date(v).toLocaleDateString("en-GB", { timeZone: "Africa/Cairo" });

interface Props {
  customerId: string;
  customerName: string;
  onClose: () => void;
}

export default function CustomerStatementModal({ customerId, customerName, onClose }: Props) {
  const [data, setData] = useState<CustomerStatement | null>(null);
  const [status, setStatus] = useState<"loading" | "loaded" | "error">("loading");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/customers/${encodeURIComponent(customerId)}/statement`)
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
  }, [customerId]);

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
    const body = data.rows
      .map(
        (r) =>
          `<tr><td>${escapeHtml(dateText(r.date))}</td><td>${escapeHtml(TYPE_AR[r.type] ?? r.type)}</td><td>${escapeHtml(r.ref ?? "")}</td><td>${escapeHtml(r.description ?? "")}</td><td>${r.debit > 0 ? money(r.debit) : "—"}</td><td>${r.credit > 0 ? money(r.credit) : "—"}</td><td>${money(r.balance)}</td></tr>`,
      )
      .join("");
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>كشف حساب ${escapeHtml(customerName)}</title><style>body{font-family:Tahoma,Arial,sans-serif;padding:24px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #ccc;padding:6px;text-align:right}th{background:#f3f4f6}h1{font-size:20px}</style></head><body><h1>كشف حساب: ${escapeHtml(customerName)}</h1><p>إجمالي الفواتير: ${money(data.totalBilled)} | المسدد: ${money(data.totalPaid)} | الصافي: ${money(data.closingBalance)}</p><table><thead><tr><th>التاريخ</th><th>النوع</th><th>الرقم</th><th>البيان</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>${body}</tbody></table></body></html>`;
    const w = window.open("", "_blank");
    if (!w) return;
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" onClick={onClose}>
      <div dir="rtl" className="max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 p-4">
          <h2 className="text-lg font-bold text-slate-900">كشف حساب: {customerName}</h2>
          <div className="flex items-center gap-2">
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
                <Stat label="عدد الحركات" value={String(data.rows.length)} tone="text-slate-700" />
              </div>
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
