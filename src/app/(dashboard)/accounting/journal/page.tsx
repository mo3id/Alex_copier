"use client";

import { useCallback, useEffect, useState } from "react";
import { usePermissions } from "@/components/PermissionsProvider";
import { formatNumberAr } from "@/lib/format-number";

interface CompanyOption { id: string; nameAr: string | null; name: string }
interface JournalLine { debit: number; credit: number; account: { code: string; name: string } }
interface JournalEntryRow {
  id: string;
  entryNumber: string;
  date: string;
  description: string;
  referenceType: string | null;
  items: JournalLine[];
  totalDebit: number;
  totalCredit: number;
}
interface TrialRow {
  accountId: string; code: string; name: string; accountType: string;
  debit: number; credit: number; balance: number;
}

export default function JournalPage() {
  // The screen sits behind the same permission as its two endpoints
  // ("companies"). Without this guard a role with no access saw an empty
  // ledger, which reads as missing data rather than as a refusal.
  const { can, ready } = usePermissions();
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [tab, setTab] = useState<"journal" | "trial">("journal");

  const [entries, setEntries] = useState<JournalEntryRow[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [rows, setRows] = useState<TrialRow[]>([]);
  const [totals, setTotals] = useState({ debit: 0, credit: 0, balanced: true, difference: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const list: CompanyOption[] = Array.isArray(data) ? data : data.companies || [];
        setCompanies(list);
        if (list.length > 0) setCompanyId(list[0].id);
      })
      .catch(() => setError("تعذر تحميل الشركات."));
  }, []);

  const load = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError("");
    try {
      if (tab === "journal") {
        const res = await fetch(`/api/accounting/journal?companyId=${companyId}&page=${page}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "تعذر تحميل القيود.");
        setEntries(data.entries || []);
        setPages(data.pages || 1);
        setTotal(data.total || 0);
      } else {
        const res = await fetch(`/api/accounting/trial-balance?companyId=${companyId}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "تعذر تحميل ميزان المراجعة.");
        setRows(data.rows || []);
        setTotals({
          debit: data.totalDebit || 0,
          credit: data.totalCredit || 0,
          balanced: Boolean(data.balanced),
          difference: data.difference || 0,
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "حدث خطأ.");
    } finally {
      setLoading(false);
    }
  }, [companyId, tab, page]);

  useEffect(() => { void load(); }, [load]);

  if (ready && !can("companies")) {
    return (
      <div className="p-6" dir="rtl">
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center">
          <p className="text-lg font-bold text-amber-800">غير مصرح بالدخول</p>
          <p className="mt-2 text-sm text-amber-700">لا تملك صلاحية الوصول إلى دفتر اليومية وميزان المراجعة. راجع مدير النظام لتعديل صلاحيات حسابك.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-slate-800">دفتر اليومية وميزان المراجعة</h1>
        <div className="flex items-center gap-2">
          <select
            value={companyId}
            onChange={(e) => { setCompanyId(e.target.value); setPage(1); }}
            className="border rounded-lg p-2 text-sm"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
            ))}
          </select>
          <div className="flex rounded-lg border overflow-hidden text-sm">
            <button
              onClick={() => { setTab("journal"); setPage(1); }}
              className={`px-3 py-2 ${tab === "journal" ? "bg-slate-800 text-white" : "bg-white text-slate-700"}`}
            >القيود</button>
            <button
              onClick={() => setTab("trial")}
              className={`px-3 py-2 ${tab === "trial" ? "bg-slate-800 text-white" : "bg-white text-slate-700"}`}
            >ميزان المراجعة</button>
          </div>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

      {tab === "journal" && (
        <div className="space-y-3">
          <p className="text-xs text-slate-500">{total} قيد — صفحة {page} من {pages}</p>
          {loading && <p className="text-sm text-slate-500">جارٍ التحميل…</p>}
          {entries.map((entry) => (
            <div key={entry.id} className="rounded-xl border bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                <div>
                  <span className="font-semibold text-slate-800">{entry.entryNumber}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-sm text-slate-700">{entry.description}</span>
                </div>
                <span className="text-xs text-slate-500">{new Date(entry.date).toLocaleDateString("ar-EG")}</span>
              </div>
              <table className="w-full mt-2 text-sm">
                <thead>
                  <tr className="text-slate-500 text-xs">
                    <th className="text-right font-medium">الحساب</th>
                    <th className="text-left font-medium">مدين</th>
                    <th className="text-left font-medium">دائن</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.items.map((line, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      <td className="py-1 text-right">{line.account.code} — {line.account.name}</td>
                      <td className="py-1 text-left tabular-nums">{line.debit ? formatNumberAr(line.debit) : "—"}</td>
                      <td className="py-1 text-left tabular-nums">{line.credit ? formatNumberAr(line.credit) : "—"}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold">
                    <td className="py-1 text-right">الإجمالي</td>
                    <td className="py-1 text-left tabular-nums">{formatNumberAr(entry.totalDebit)}</td>
                    <td className="py-1 text-left tabular-nums">{formatNumberAr(entry.totalCredit)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40"
            >السابق</button>
            <button
              disabled={page >= pages}
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
              className="rounded-lg border px-3 py-2 text-sm disabled:opacity-40"
            >التالي</button>
          </div>
        </div>
      )}

      {tab === "trial" && (
        <div className="space-y-3">
          <div className={`rounded-lg border p-3 text-sm ${totals.balanced ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-red-300 bg-red-50 text-red-800"}`}>
            {totals.balanced
              ? `الميزان متوازن: مدين ${formatNumberAr(totals.debit)} = دائن ${formatNumberAr(totals.credit)}`
              : `الميزان غير متوازن بفرق ${formatNumberAr(totals.difference)}`}
          </div>
          <div className="overflow-x-auto rounded-xl border bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs">
                <tr>
                  <th className="p-2 text-right font-medium">الكود</th>
                  <th className="p-2 text-right font-medium">الحساب</th>
                  <th className="p-2 text-left font-medium">مدين</th>
                  <th className="p-2 text-left font-medium">دائن</th>
                  <th className="p-2 text-left font-medium">الرصيد</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.accountId} className="border-t border-slate-100">
                    <td className="p-2 text-right">{row.code}</td>
                    <td className="p-2 text-right">{row.name}</td>
                    <td className="p-2 text-left tabular-nums">{row.debit ? formatNumberAr(row.debit) : "—"}</td>
                    <td className="p-2 text-left tabular-nums">{row.credit ? formatNumberAr(row.credit) : "—"}</td>
                    <td className="p-2 text-left tabular-nums">{formatNumberAr(row.balance)}</td>
                  </tr>
                ))}
                <tr className="border-t font-semibold bg-slate-50">
                  <td className="p-2" colSpan={2}>الإجمالي</td>
                  <td className="p-2 text-left tabular-nums">{formatNumberAr(totals.debit)}</td>
                  <td className="p-2 text-left tabular-nums">{formatNumberAr(totals.credit)}</td>
                  <td className="p-2" />
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
