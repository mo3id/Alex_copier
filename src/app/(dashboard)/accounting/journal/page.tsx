"use client";

import Link from "next/link";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Printer, FileSpreadsheet, FileText, X, Plus, Trash2, Undo2 } from "lucide-react";
import { useToast } from "@/components/UIProvider";
import Pagination from "@/components/Pagination";
import { formatNumberAr } from "@/lib/format-number";
import JournalEntryDeleteDialog from "@/components/accounting/JournalEntryDeleteDialog";
import { afterEntryDeleted } from "@/lib/journal-list-state";
import { isReversalReferenceType } from "@/lib/journal-reversal-entry";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { exportRowsToCsv } from "@/lib/csv";
import { useI18n } from "@/i18n/context";
import { SectionIcon } from "@/components/design/PageSurface";
import { sourceText } from "@/lib/journal-source-label";
import DateField from "@/components/DateField";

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
// The reference type is a database value; the paper and the panel should name it
// the way the office names it.
interface JournalEntryDetail {
  id: string;
  entryNumber: string;
  date: string;
  description: string;
  referenceType: string | null;
  referenceId: string | null;
  isVerified: boolean;
  createdAt: string;
  items: JournalLine[];
  totalDebit: number;
  totalCredit: number;
  postedBy: string | null;
  postedAt: string | null;
  postedAction: string | null;
}

interface TrialRow {
  accountId: string; code: string; name: string; accountType: string;
  openingDebit: number; openingCredit: number;
  movementDebit: number; movementCredit: number;
  closingDebit: number; closingCredit: number;
  debit: number; credit: number; balance: number;
}

type Preset = "today" | "yesterday" | "last7" | "thisMonth" | "lastMonth" | "thisYear" | "custom" | "all";

const PRESETS: { key: Preset; labelKey: string }[] = [
  { key: "today", labelKey: "period.today" },
  { key: "yesterday", labelKey: "period.yesterday" },
  { key: "last7", labelKey: "period.last7" },
  { key: "thisMonth", labelKey: "period.thisMonth" },
  { key: "lastMonth", labelKey: "period.lastMonth" },
  { key: "thisYear", labelKey: "period.thisYear" },
  { key: "all", labelKey: "period.all" },
];

export default function JournalPage() {
  const { t, locale } = useI18n();
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [tab, setTab] = useState<"journal" | "trial" | "ledger">("journal");
  // دفتر الأستاذ: حركة حساب واحد بالتفصيل لنفس الفترة.
  const [ledgerAccounts, setLedgerAccounts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [ledgerAccountId, setLedgerAccountId] = useState("");
  const [ledger, setLedger] = useState<{
    account: { code: string; name: string } | null;
    openingBalance: number;
    rows: Array<{ date: string; entryNumber: string; description: string; debit: number; credit: number; balance: number }>;
    totals: { debit: number; credit: number; closing: number };
  } | null>(null);
  const [ledgerPage, setLedgerPage] = useState(1);
  // تجميع حركة اليومية على يوم/أسبوع/شهر — نفس الفلترة، مجموع لكل فترة.
  const [groupBy, setGroupBy] = useState("");
  const [groups, setGroups] = useState<Array<{ key: string; debit: number; credit: number; entries: number }>>([]);

  const [entries, setEntries] = useState<JournalEntryRow[]>([]);
  const [detail, setDetail] = useState<JournalEntryDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // Deleting an entry is the one exception to «a journal entry is never deleted»:
  // it exists for entries nothing answers, and it is written to the log with the
  // entry's whole content before the row goes.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const [detailError, setDetailError] = useState("");

  const openDetail = useCallback(async (id: string) => {
    setDetailError("");
    setDetail(null);
    setDetailLoading(true);
    try {
      const query = new URLSearchParams({ entryId: id });
      if (companyId) query.set("companyId", companyId);
      const res = await fetch(`/api/accounting/journal?${query.toString()}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDetailError(body?.error ?? "تعذر فتح القيد.");
        return;
      }
      setDetail(body.entry as JournalEntryDetail);
    } catch {
      setDetailError("تعذر فتح القيد.");
    } finally {
      setDetailLoading(false);
    }
  }, [companyId]);

  const closeDetail = useCallback(() => {
    setDetail(null);
    setDetailError("");
  }, []);

  const printEntry = useCallback(() => {
    if (!detail) return;
    const meta = [
      { label: "رقم القيد", value: detail.entryNumber },
      { label: "التاريخ", value: new Date(detail.date).toLocaleDateString("ar-EG-u-nu-latn") },
      { label: "البيان", value: detail.description },
      {
        label: "المصدر",
        value: sourceText(detail),
      },
      { label: "سجّله", value: detail.postedBy ?? "النظام" },
      { label: "وقت التسجيل", value: new Date(detail.createdAt).toLocaleString("ar-EG-u-nu-latn") },
    ];
    const rows = detail.items.map((line) => [
      `${line.account.code} — ${line.account.name}`,
      line.debit ? formatNumberAr(line.debit) : "—",
      line.credit ? formatNumberAr(line.credit) : "—",
    ]);
    rows.push(["الإجمالي", formatNumberAr(detail.totalDebit), formatNumberAr(detail.totalCredit)]);
    const html = buildPrintTable(`قيد ${detail.entryNumber}`, ["الحساب", "مدين", "دائن"], rows, locale, meta);
    void printHtmlDocument(html, `قيد ${detail.entryNumber}`);
  }, [detail, locale]);
  const [page, setPage] = useState(1);
  // The order the whole journal is read in, newest first to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "date", dir: "desc" });
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [journalTotals, setJournalTotals] = useState({ debit: 0, credit: 0 });
  const [periodLabel, setPeriodLabel] = useState("");

  const [rows, setRows] = useState<TrialRow[]>([]);
  const [trialTotals, setTrialTotals] = useState({
    openingDebit: 0, openingCredit: 0, movementDebit: 0, movementCredit: 0, closingDebit: 0, closingCredit: 0,
  });
  const [movementOnly, setMovementOnly] = useState(false);
  // Off by default: the reversal half stays in the books, it is only folded out
  // of the list so a day of movements reads without a pair per deleted document.
  const [hideReversals, setHideReversals] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // The period the reader picks is resolved on the server, so the rows, the
  // totals and the printed sheet all describe the same dates.
  const [preset, setPreset] = useState<Preset>("thisMonth");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    fetch("/api/companies", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const list: CompanyOption[] = Array.isArray(data) ? data : data.companies || [];
        setCompanies(list);
        if (list.length > 0) setCompanyId(list[0].id);
      })
      .catch(() => setError(t("ui.couldNotLoadTheCompanies")));
  }, [t]);

  useEffect(() => {
    if (!companyId) return;
    fetch(`/api/accounts?companyId=${companyId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        const list = (data.accounts || []).filter((a: { isActive: boolean }) => a.isActive);
        setLedgerAccounts(list);
        setLedgerAccountId((current) => (list.some((a: { id: string }) => a.id === current) ? current : list[0]?.id ?? ""));
      })
      .catch(() => setLedgerAccounts([]));
  }, [companyId]);

  const query = useMemo(() => {
    const params = new URLSearchParams({ companyId });
    if (preset === "custom") {
      if (from) params.set("from", from);
      if (to) params.set("to", to);
    } else if (preset !== "all") {
      params.set("period", preset);
    }
    if (movementOnly) params.set("opening", "0");
    if (hideReversals) params.set("hideReversals", "1");
    if (groupBy) params.set("group", groupBy);
    params.set("sort", sort.field);
    params.set("dir", sort.dir);
    return params.toString();
  }, [companyId, preset, from, to, movementOnly, hideReversals, groupBy, sort.field, sort.dir]);

  const load = useCallback(async () => {
    if (!companyId) return;
    setLoading(true);
    setError("");
    try {
      if (tab === "journal") {
        const res = await fetch(`/api/accounting/journal?${query}&page=${page}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("ui.couldNotLoadTheEntries"));
        setEntries(data.entries || []);
        setPages(data.pages || 1);
        setTotal(data.total || 0);
        setJournalTotals({ debit: data.totals?.debit ?? 0, credit: data.totals?.credit ?? 0 });
        setGroups(Array.isArray(data.groups) ? data.groups : []);
        setPeriodLabel(data.period?.label ?? "");
      } else if (tab === "ledger") {
        if (!ledgerAccountId) { setLedger(null); return; }
        const res = await fetch(`/api/accounting/ledger?${query}&accountId=${ledgerAccountId}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("ui.couldNotLoadTheEntries"));
        setLedger({ account: data.account, openingBalance: data.openingBalance ?? 0, rows: data.rows || [], totals: data.totals });
        setPeriodLabel(data.period?.label ?? "");
      } else {
        const res = await fetch(`/api/accounting/trial-balance?${query}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("ui.couldNotLoadTheTrial"));
        setRows(data.rows || []);
        setTrialTotals({
          openingDebit: data.totals?.openingDebit ?? 0,
          openingCredit: data.totals?.openingCredit ?? 0,
          movementDebit: data.totals?.movementDebit ?? 0,
          movementCredit: data.totals?.movementCredit ?? 0,
          closingDebit: data.totals?.closingDebit ?? 0,
          closingCredit: data.totals?.closingCredit ?? 0,
        });
        setPeriodLabel(data.period?.label ?? "");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t("ui.anErrorOccurred"));
    } finally {
      setLoading(false);
    }
  }, [companyId, tab, page, query, t, ledgerAccountId]);

  /**
   * Removes the entry the panel is showing, and only after the reason is
   * written. The server keeps the copy in the audit log before the row goes.
   */
  const deleteEntry = useCallback(async (reason: string) => {
    if (!detail) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/accounting/journal/${encodeURIComponent(detail.id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(body?.error ?? "تعذر حذف القيد.");
        return;
      }
      toastSuccess(`اتحذف القيد ${body?.entryNumber ?? detail.entryNumber} وسُجّل في سجل التدقيق بالسبب.`);
      setDeleteOpen(false);
      // The row and the «X قيد» badge move now, not after a reload.
      const after = afterEntryDeleted({ entries, total, page }, detail.id);
      setEntries(after.entries);
      setTotal(after.total);
      if (after.page !== page) setPage(after.page);
      closeDetail();
      await load();
    } catch {
      setDeleteError("تعذر الاتصال بالسيرفر.");
    } finally {
      setDeleteBusy(false);
    }
  }, [detail, entries, total, page, closeDetail, load, toastSuccess]);


  useEffect(() => { void load(); }, [load]);

  const companyName = companies.find((c) => c.id === companyId)?.nameAr || companies.find((c) => c.id === companyId)?.name || "";

  const print = async () => {
    const meta = [
      { label: t("ui.company"), value: companyName },
      { label: t("period.period"), value: periodLabel || t("period.all") },
    ];
    if (tab === "journal") {
      const headers = [t("ui.entryNumber"), t("ui.date"), t("ui.account"), t("ui.debit"), t("ui.credit_3"), t("ui.description")];
      const body: string[][] = [];
      for (const entry of entries) {
        entry.items.forEach((line, index) => {
          body.push([
            index === 0 ? entry.entryNumber : "",
            index === 0 ? new Date(entry.date).toLocaleDateString("ar-EG-u-nu-latn") : "",
            `${line.account.code} — ${line.account.name}`,
            line.debit ? formatNumberAr(line.debit) : "",
            line.credit ? formatNumberAr(line.credit) : "",
            index === 0 ? entry.description : "",
          ]);
        });
      }
      meta.push({ label: t("ui.rowsPrinted"), value: String(entries.length) });
      meta.push({ label: t("ui.totalDebitCredit"), value: `${formatNumberAr(journalTotals.debit)} / ${formatNumberAr(journalTotals.credit)}` });
      await printHtmlDocument(buildPrintTable(t("ui.journal"), headers, body, locale, meta), t("ui.journal"));
      return;
    }
    if (tab === "ledger") {
      const headers = [t("ui.date"), t("ui.entryNumber"), t("ui.description"), t("ui.debit"), t("ui.credit_3"), t("ui.balance")];
      const body = (ledger?.rows ?? []).map((row) => [
        new Date(row.date).toLocaleDateString("ar-EG-u-nu-latn"),
        row.entryNumber,
        row.description || "",
        row.debit ? formatNumberAr(row.debit) : "",
        row.credit ? formatNumberAr(row.credit) : "",
        formatNumberAr(row.balance),
      ]);
      meta.push({ label: t("ui.account"), value: ledger?.account ? `${ledger.account.code} — ${ledger.account.name}` : "" });
      meta.push({ label: t("ui.openingBalance"), value: formatNumberAr(ledger?.openingBalance ?? 0) });
      meta.push({ label: t("ui.rowsPrinted"), value: String(body.length) });
      meta.push({ label: t("ui.totalDebitCredit"), value: `${formatNumberAr(ledger?.totals.debit ?? 0)} / ${formatNumberAr(ledger?.totals.credit ?? 0)}` });
      meta.push({ label: t("ui.balance"), value: formatNumberAr(ledger?.totals.closing ?? 0) });
      await printHtmlDocument(buildPrintTable(t("ui.journal"), headers, body, locale, meta), t("ui.journal"));
      return;
    }
    const headers = movementOnly
      ? [t("ui.code"), t("ui.account"), t("period.movementDebit"), t("period.movementCredit")]
      : [t("ui.code"), t("ui.account"), t("period.openingDebit"), t("period.openingCredit"), t("period.movementDebit"), t("period.movementCredit"), t("period.closingDebit"), t("period.closingCredit")];
    const body = rows.map((row) =>
      movementOnly
        ? [row.code, row.name, row.movementDebit ? formatNumberAr(row.movementDebit) : "", row.movementCredit ? formatNumberAr(row.movementCredit) : ""]
        : [
            row.code, row.name,
            row.openingDebit ? formatNumberAr(row.openingDebit) : "", row.openingCredit ? formatNumberAr(row.openingCredit) : "",
            row.movementDebit ? formatNumberAr(row.movementDebit) : "", row.movementCredit ? formatNumberAr(row.movementCredit) : "",
            row.closingDebit ? formatNumberAr(row.closingDebit) : "", row.closingCredit ? formatNumberAr(row.closingCredit) : "",
          ],
    );
    meta.push({ label: t("ui.rowsPrinted"), value: String(rows.length) });
    await printHtmlDocument(buildPrintTable(t("ui.trialBalance"), headers, body, locale, meta), t("ui.trialBalance"));
  };

  // التصدير بيطلّع كل الصفوف المفلترة، مش الصفحة اللي على الشاشة بس.
  const exportCsv = () => {
    const name = companyName ? `${companyName} - ` : "";
    // ملف فاضي مش تصدير: من غير الكلمة دي الضغطة بتبان كأن الشاشة علّقت.
    const rowCount = tab === "journal" ? entries.length : tab === "ledger" ? (ledger?.rows?.length ?? 0) : rows.length;
    if (rowCount === 0) {
      toastInfo(t("common.nothingToExport"));
      return;
    }
    if (tab === "journal") {
      const headers = [t("ui.entryNumber"), t("ui.date"), t("ui.account"), t("ui.debit"), t("ui.credit_3"), t("ui.description")];
      const body: string[][] = [];
      for (const entry of entries) {
        entry.items.forEach((line, index) => {
          body.push([
            index === 0 ? entry.entryNumber : "",
            index === 0 ? new Date(entry.date).toLocaleDateString("ar-EG-u-nu-latn") : "",
            `${line.account.code} — ${line.account.name}`,
            String(line.debit ?? 0),
            String(line.credit ?? 0),
            index === 0 ? entry.description || "" : "",
          ]);
        });
      }
      exportRowsToCsv(`${name}${t("ui.journal")}`, headers, body);
      return;
    }
    if (tab === "ledger") {
      const headers = [t("ui.date"), t("ui.entryNumber"), t("ui.description"), t("ui.debit"), t("ui.credit_3"), t("ui.balance")];
      const body = (ledger?.rows ?? []).map((row) => [
        new Date(row.date).toLocaleDateString("ar-EG-u-nu-latn"),
        row.entryNumber,
        row.description || "",
        String(row.debit),
        String(row.credit),
        String(row.balance),
      ]);
      exportRowsToCsv(`${name}${ledger?.account?.name ?? ""}`, headers, body);
      return;
    }
    const headers = movementOnly
      ? [t("ui.code"), t("ui.account"), t("period.movementDebit"), t("period.movementCredit")]
      : [t("ui.code"), t("ui.account"), t("period.openingDebit"), t("period.openingCredit"), t("period.movementDebit"), t("period.movementCredit"), t("period.closingDebit"), t("period.closingCredit")];
    const body = rows.map((row) =>
      movementOnly
        ? [row.code, row.name, String(row.movementDebit ?? 0), String(row.movementCredit ?? 0)]
        : [row.code, row.name, String(row.openingDebit ?? 0), String(row.openingCredit ?? 0), String(row.movementDebit ?? 0), String(row.movementCredit ?? 0), String(row.closingDebit ?? 0), String(row.closingCredit ?? 0)],
    );
    exportRowsToCsv(`${name}${t("ui.trialBalance")}`, headers, body);
  };

  const balanced = Math.abs(trialTotals.movementDebit - trialTotals.movementCredit) < 0.005;
  const difference = Math.round((trialTotals.movementDebit - trialTotals.movementCredit) * 100) / 100;

  return (
    <div className="space-y-4 p-4 sm:p-6" dir="rtl">
      <div>
        <div>
          <h1 className="text-xl font-bold text-slate-800 flex items-center gap-2"><SectionIcon section="discrepancies" size="sm" />{t("ui.journalAndTrialBalance")}</h1>
          <p className="mt-1 text-xs text-slate-500">{periodLabel}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
        {PRESETS.map((item) => (
          <button
            key={item.key}
            onClick={() => { setPreset(item.key); setPage(1); }}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              preset === item.key ? "bg-blue-600 text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >{t(item.labelKey)}</button>
        ))}
        <span className="mx-1 text-xs text-slate-400">|</span>
        <DateField value={from} onChange={(iso) => { setFrom(iso); setPreset("custom"); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
        <span className="text-xs text-slate-400">{t("period.to")}</span>
        <DateField value={to} onChange={(iso) => { setTo(iso); setPreset("custom"); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs" />
        {tab === "journal" && (
          <label className="ms-auto flex items-center gap-2 text-xs text-slate-600">
            تجميع الحركة:
            <select
              value={groupBy}
              onChange={(e) => { setGroupBy(e.target.value); setPage(1); }}
              className="min-w-[130px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700"
            >
              <option value="">بدون تجميع</option>
              <option value="day">يومي</option>
              <option value="week">أسبوعي</option>
              <option value="month">شهري</option>
            </select>
          </label>
        )}
        {/* Which company's books are on screen. The screen opens on one company
          without saying so, and a zero on the wrong company reads as "the
          entries are gone". */}
      {tab !== "trial" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <span className="font-semibold">{t("ui.theseFiguresAreFor", { p1: companyName || t("ui.allCompanies") })}</span>
          <span className="text-xs text-slate-500">{t("ui.changeTheCompanyFromTheListAbove")}</span>
        </div>
      )}

      {tab === "trial" && (
          <label className="ms-auto flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={movementOnly} onChange={(e) => setMovementOnly(e.target.checked)} />
            {t("period.movementOnly")}
          </label>
        )}
      </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={companyId}
            onChange={(e) => { setCompanyId(e.target.value); setPage(1); }}
            className="min-w-[180px] rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-700"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
            ))}
          </select>
          <div className="flex overflow-hidden rounded-lg border border-slate-200 text-sm">
            <button
              onClick={() => { setTab("journal"); setPage(1); }}
              className={`px-3 py-2 ${tab === "journal" ? "bg-blue-600 text-white" : "bg-white text-slate-700"}`}
            >{t("ui.entries")}</button>
            <button
              onClick={() => setTab("trial")}
              className={`px-3 py-2 ${tab === "trial" ? "bg-blue-600 text-white" : "bg-white text-slate-700"}`}
            >{t("ui.trialBalance")}</button>
            <button
              onClick={() => { setTab("ledger"); setLedgerPage(1); }}
              className={`px-3 py-2 ${tab === "ledger" ? "bg-blue-600 text-white" : "bg-white text-slate-700"}`}
            >دفتر الأستاذ</button>
          </div>
          {/* The manual entry screen existed but nothing linked to it: the
              accountant had no way to reach it from the books. */}
          <Link
            href="/accounting/manual-entry"
            className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Plus size={15} />
            {t("ui.manualEntry")}
          </Link>
          <button onClick={() => void print()} className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100">
            <Printer size={15} /> {t("ui.print")}
          </button>
          <button onClick={() => exportCsv()} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <FileSpreadsheet size={15} /> {t("ui.export")}
          </button>
        </div>

      {error && <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{error}</div>}

      {tab === "journal" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-600">{t("ui.p1EntriesPageP2Of", { p1: total, p2: page, p3: pages })}</span>
            <button
              type="button"
              aria-pressed={hideReversals}
              onClick={() => { setHideReversals((current) => !current); setPage(1); }}
              title="القيود العكسية بتفضل في الدفاتر — ده بيخفيها من القايمة بس"
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${hideReversals ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
            >
              إخفاء القيود الملغاة
            </button>
            <span className="rounded-lg bg-blue-50 px-3 py-1.5 text-xs text-blue-800">
              {t("ui.totalDebitCredit")}: <span className="font-bold tabular-nums">{formatNumberAr(journalTotals.debit)}</span> / <span className="font-bold tabular-nums">{formatNumberAr(journalTotals.credit)}</span>
            </span>
          </div>
          {groupBy && groups.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 bg-slate-50/60 px-3 py-2 text-sm font-semibold text-slate-700">
                تجميع الحركة — {groupBy === "day" ? "يومي" : groupBy === "week" ? "أسبوعي" : "شهري"}
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs text-slate-500">
                    <th className="px-3 py-2 text-start font-medium">الفترة</th>
                    <th className="px-3 py-2 text-start font-medium">عدد القيود</th>
                    <th className="px-3 py-2 text-start font-medium">{t("ui.debit")}</th>
                    <th className="px-3 py-2 text-start font-medium">{t("ui.credit_3")}</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((group) => (
                    <tr key={group.key} className="border-b border-slate-50">
                      <td className="px-3 py-2 text-xs text-slate-700">
                        {groupBy === "month"
                          ? new Date(group.key).toLocaleDateString("ar-EG-u-nu-latn", { year: "numeric", month: "long" })
                          : groupBy === "week"
                            ? `أسبوع ${new Date(group.key).toLocaleDateString("ar-EG-u-nu-latn")}`
                            : new Date(group.key).toLocaleDateString("ar-EG-u-nu-latn")}
                      </td>
                      <td className="px-3 py-2 text-xs tabular-nums text-slate-600">{group.entries}</td>
                      <td className="px-3 py-2 text-xs font-medium tabular-nums text-slate-800">{formatNumberAr(group.debit)}</td>
                      <td className="px-3 py-2 text-xs font-medium tabular-nums text-slate-800">{formatNumberAr(group.credit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {loading && <p className="text-sm text-slate-500">{t("ui.loading_2")}</p>}
          {/* The entries read as cards, not a table, so the order is chosen
              above the list instead of on column headers. Same rule: the server
              orders the whole journal, and the arrow says which way. */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-slate-500">{t("ui.sortBy")}</span>
            {([
              { field: "date", label: t("ui.date"), dates: true },
              { field: "entryNumber", label: t("ui.entryNumber"), dates: false },
              { field: "description", label: t("ui.description"), dates: false },
            ] as const).map(({ field, label, dates }) => {
              const active = sort.field === field;
              const arrow = active ? (sort.dir === "asc" ? "▲" : "▼") : "↕";
              return (
                <button
                  key={field}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setSort((current) =>
                      current.field === field
                        ? { field, dir: current.dir === "asc" ? "desc" : "asc" }
                        : { field, dir: dates ? "desc" : "asc" },
                    );
                    setPage(1);
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition ${active ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}
                >
                  {label}
                  <span aria-hidden="true">{arrow}</span>
                </button>
              );
            })}
          </div>
          {entries.length === 0 && !loading && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">{t("common.noData")}</p>}
          {entries.map((entry) => (
            <div key={entry.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 px-3 py-2">
                <div className="min-w-0">
                  <span className="font-semibold text-slate-800">{entry.entryNumber}</span>
                  <span className="mx-2 text-slate-300">·</span>
                  <span className="text-sm text-slate-700">{entry.description}</span>
                  {/* The reversal half of a deleted or edited document: say so on
                      the row, so the pair reads as one story and not as a second
                      movement. The document's number is in the description. */}
                  {isReversalReferenceType(entry.referenceType) && (
                    <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                      عكس قيد
                    </span>
                  )}
                </div>
                <span className="flex items-center gap-2">
                  <span className="rounded-md bg-white px-2 py-0.5 text-xs text-slate-500 ring-1 ring-slate-200">
                    {new Date(entry.date).toLocaleDateString("ar-EG-u-nu-latn")}
                  </span>
                  <button
                    onClick={() => void openDetail(entry.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileText size={13} /> تفاصيل القيد
                  </button>
                  {/* A journal entry is never edited or deleted: the correction
                      is a reversing entry. The screen opens filled with the same
                      accounts and the debit and credit swapped. */}
                  <a
                    href={`/accounting/manual-entry?reverse=${encodeURIComponent(entry.id)}${companyId ? `&company=${encodeURIComponent(companyId)}` : ""}`}
                    className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                    title="قيد عكسي"
                  >
                    <Undo2 size={13} /> قيد عكسي
                  </a>
                </span>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-slate-500">
                    <th className="px-3 py-1.5 text-right font-medium">{t("ui.account")}</th>
                    <th className="px-3 py-1.5 text-left font-medium text-emerald-700">{t("ui.debit")}</th>
                    <th className="px-3 py-1.5 text-left font-medium text-rose-700">{t("ui.credit_3")}</th>
                  </tr>
                </thead>
                <tbody>
                  {entry.items.map((line, i) => (
                    <tr key={i} className={i % 2 === 1 ? "bg-slate-50/50" : ""}>
                      <td className="px-3 py-1.5 text-right text-slate-700">{line.account.code} — {line.account.name}</td>
                      <td className="px-3 py-1.5 text-left tabular-nums text-emerald-700">{line.debit ? formatNumberAr(line.debit) : "—"}</td>
                      <td className="px-3 py-1.5 text-left tabular-nums text-rose-700">{line.credit ? formatNumberAr(line.credit) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-800">
                    <td className="px-3 py-1.5 text-right">{t("ui.total_3")}</td>
                    <td className="px-3 py-1.5 text-left tabular-nums">{formatNumberAr(entry.totalDebit)}</td>
                    <td className="px-3 py-1.5 text-left tabular-nums">{formatNumberAr(entry.totalCredit)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ))}
          {(detail || detailLoading || detailError) && (
            <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4" role="dialog" aria-modal="true" dir="rtl">
              <div className="mt-8 w-full max-w-3xl overflow-hidden rounded-2xl bg-white shadow-2xl">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800">{detail ? "قيد " + detail.entryNumber : "تفاصيل القيد"}</p>
                    {detail && <p className="mt-0.5 truncate text-xs text-slate-500">{detail.description}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={printEntry} disabled={!detail} className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50">
                      <Printer size={14} /> طباعة القيد
                    </button>
                    {/* For entries nothing answers — a test round's leftover, an
                        archived product's opening entry. Reason first, log first. */}
                    <button
                      onClick={() => { setDeleteOpen(true); setDeleteError(""); }}
                      disabled={!detail}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 disabled:opacity-50"
                      title="حذف القيد — للمدير العام ومدير الشركة والمحاسب"
                    >
                      <Trash2 size={14} /> حذف القيد
                    </button>
                    <button onClick={closeDetail} title="إغلاق" className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100">
                      <X size={15} />
                    </button>
                  </div>
                </div>
                <div className="px-4 py-3">
                  {detailLoading && <p className="text-sm text-slate-500">جارٍ فتح القيد…</p>}
                  {detailError && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{detailError}</p>}
                  {detail && (
                    <>
                      <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                        <div>
                          <p className="text-slate-500">التاريخ</p>
                          <p className="mt-0.5 font-semibold text-slate-800">{new Date(detail.date).toLocaleDateString("ar-EG-u-nu-latn")}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">المصدر</p>
                          <p className="mt-0.5 font-semibold text-slate-800">{sourceText(detail)}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">سجّله</p>
                          <p className="mt-0.5 font-semibold text-slate-800">{detail.postedBy ?? "النظام"}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">وقت التسجيل</p>
                          <p className="mt-0.5 font-semibold text-slate-800">{new Date(detail.createdAt).toLocaleString("ar-EG-u-nu-latn")}</p>
                        </div>
                      </div>
                      <table className="mt-3 w-full text-sm">
                        <thead>
                          <tr className="text-xs text-slate-500">
                            <th className="px-2 py-1.5 text-right font-medium">الحساب</th>
                            <th className="px-2 py-1.5 text-left font-medium text-emerald-700">مدين</th>
                            <th className="px-2 py-1.5 text-left font-medium text-rose-700">دائن</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detail.items.map((line, i) => (
                            <tr key={i} className={i % 2 === 1 ? "bg-slate-50/60" : ""}>
                              <td className="px-2 py-1.5 text-right text-slate-700">{line.account.code} — {line.account.name}</td>
                              <td className="px-2 py-1.5 text-left tabular-nums text-emerald-700">{line.debit ? formatNumberAr(line.debit) : "—"}</td>
                              <td className="px-2 py-1.5 text-left tabular-nums text-rose-700">{line.credit ? formatNumberAr(line.credit) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-slate-200 bg-slate-50 font-semibold text-slate-800">
                            <td className="px-2 py-1.5 text-right">الإجمالي</td>
                            <td className="px-2 py-1.5 text-left tabular-nums">{formatNumberAr(detail.totalDebit)}</td>
                            <td className="px-2 py-1.5 text-left tabular-nums">{formatNumberAr(detail.totalCredit)}</td>
                          </tr>
                        </tfoot>
                      </table>
                      <p className={Math.round(detail.totalDebit) === Math.round(detail.totalCredit) ? "mt-2 text-xs font-semibold text-emerald-700" : "mt-2 text-xs font-semibold text-rose-700"}>
                        {Math.round(detail.totalDebit) === Math.round(detail.totalCredit) ? "القيد متوازن" : "القيد غير متوازن"}
                      </p>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
          <div className="flex items-center justify-between">
            <button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:opacity-40">{t("ui.previous")}</button>
            <button disabled={page >= pages} onClick={() => setPage((p) => Math.min(pages, p + 1))} className="rounded-lg border border-slate-200 px-3 py-2 text-sm disabled:opacity-40">{t("ui.next")}</button>
          </div>
        </div>
      )}

      {tab === "ledger" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <label htmlFor="الحساب" className="text-xs text-slate-500">الحساب</label>
            <select id="الحساب"
              value={ledgerAccountId}
              onChange={(event) => { setLedgerAccountId(event.target.value); setLedgerPage(1); }}
              className="min-w-[240px] rounded-lg border border-slate-200 bg-white p-2 text-sm text-slate-700"
            >
              {ledgerAccounts.map((account) => (
                <option key={account.id} value={account.id}>{account.code} — {account.name}</option>
              ))}
            </select>
            {ledger && (
              <span className="rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
                رصيد أول المدة: <span className="font-bold tabular-nums">{formatNumberAr(ledger.openingBalance)}</span>
                {" · "}مدين <span className="font-bold tabular-nums">{formatNumberAr(ledger.totals.debit)}</span>
                {" · "}دائن <span className="font-bold tabular-nums">{formatNumberAr(ledger.totals.credit)}</span>
                {" · "}رصيد آخر المدة: <span className="font-bold tabular-nums">{formatNumberAr(ledger.totals.closing)}</span>
              </span>
            )}
          </div>
          {loading && <p className="text-sm text-slate-500">{t("ui.loading_2")}</p>}
          {!loading && ledger && ledger.rows.length === 0 && (
            <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">{t("common.noData")}</p>
          )}
          {ledger && ledger.rows.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-600">
                  <tr className="bg-slate-50">
                    <th className="px-2 py-2 text-start font-medium">{t("ui.date")}</th>
                    <th className="px-2 py-2 text-start font-medium">{t("ui.entryNumber")}</th>
                    <th className="px-2 py-2 text-start font-medium">{t("ui.description")}</th>
                    <th className="px-2 py-2 text-start font-medium">{t("ui.debit")}</th>
                    <th className="px-2 py-2 text-start font-medium">{t("ui.credit_3")}</th>
                    <th className="px-2 py-2 text-start font-medium">الرصيد</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.rows
                    .slice((Math.min(ledgerPage, Math.max(1, Math.ceil(ledger.rows.length / 10))) - 1) * 10, Math.min(ledgerPage, Math.max(1, Math.ceil(ledger.rows.length / 10))) * 10)
                    .map((row, index) => (
                    <tr key={`${row.entryNumber}-${index}`} className="border-t border-slate-100">
                      <td className="px-2 py-1.5 tabular-nums">{new Date(row.date).toLocaleDateString("en-GB")}</td>
                      <td className="px-2 py-1.5 font-mono text-xs">{row.entryNumber}</td>
                      <td className="max-w-[280px] truncate px-2 py-1.5" title={row.description}>{row.description}</td>
                      <td className="px-2 py-1.5 tabular-nums">{row.debit ? formatNumberAr(row.debit) : "—"}</td>
                      <td className="px-2 py-1.5 tabular-nums">{row.credit ? formatNumberAr(row.credit) : "—"}</td>
                      <td className="px-2 py-1.5 font-semibold tabular-nums">{formatNumberAr(row.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                currentPage={Math.min(ledgerPage, Math.max(1, Math.ceil(ledger.rows.length / 10)))}
                totalPages={Math.max(1, Math.ceil(ledger.rows.length / 10))}
                onPageChange={setLedgerPage}
                totalItems={ledger.rows.length}
                pageSize={10}
                showSummaryWhenSinglePage
              />
            </div>
          )}
        </div>
      )}

      {tab === "trial" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className={`rounded-xl border px-3 py-2 text-sm font-semibold ${balanced ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-red-300 bg-red-50 text-red-800"}`}>
              {balanced
                ? t("ui.theBalanceIsEvenDebit", { p1: formatNumberAr(trialTotals.movementDebit), p2: formatNumberAr(trialTotals.movementCredit) })
                : t("ui.theBalanceIsNotEven", { p1: formatNumberAr(difference) })}
            </div>
            {/* Which company these figures belong to. The screen opened on one
                company's books without saying so, and a balanced zero on the
                wrong company reads as a broken report. */}
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
              {t("ui.theseFiguresAreFor", { p1: companyName || t("ui.allCompanies") })}
            </div>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-600">
                <tr className="bg-slate-50">
                  <th rowSpan={2} className="border-b border-slate-200 px-2 py-1.5 text-right font-medium">{t("ui.code")}</th>
                  <th rowSpan={2} className="border-b border-slate-200 px-2 py-1.5 text-right font-medium">{t("ui.account")}</th>
                  {!movementOnly && <th colSpan={2} className="border-b border-s border-slate-200 bg-slate-100/70 px-2 py-1.5 text-center font-semibold">{t("period.opening")}</th>}
                  <th colSpan={2} className="border-b border-s border-slate-200 bg-blue-50 px-2 py-1.5 text-center font-semibold text-blue-800">{t("period.movement")}</th>
                  {!movementOnly && <th colSpan={2} className="border-b border-s border-slate-200 bg-slate-100/70 px-2 py-1.5 text-center font-semibold">{t("period.closing")}</th>}
                </tr>
                <tr className="bg-slate-50 text-[11px] text-slate-500">
                  {!movementOnly && <><th className="px-2 py-1 text-left font-medium text-emerald-700">{t("ui.debit")}</th><th className="px-2 py-1 text-left font-medium text-rose-700">{t("ui.credit_3")}</th></>}
                  <th className="px-2 py-1 text-left font-medium text-emerald-700">{t("ui.debit")}</th>
                  <th className="px-2 py-1 text-left font-medium text-rose-700">{t("ui.credit_3")}</th>
                  {!movementOnly && <><th className="px-2 py-1 text-left font-medium text-emerald-700">{t("ui.debit")}</th><th className="px-2 py-1 text-left font-medium text-rose-700">{t("ui.credit_3")}</th></>}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && !loading && (
                  <tr><td colSpan={movementOnly ? 4 : 8} className="px-3 py-4 text-center text-slate-500">{t("common.noData")}</td></tr>
                )}
                {rows.map((row, index) => (
                  <tr key={row.accountId} className={index % 2 === 1 ? "bg-slate-50/50" : ""}>
                    <td className="px-2 py-1.5 text-right tabular-nums text-slate-600">{row.code}</td>
                    <td className="px-2 py-1.5 text-right text-slate-800">{row.name}</td>
                    {!movementOnly && <>
                      <td className="px-2 py-1.5 text-left tabular-nums text-emerald-700">{row.openingDebit ? formatNumberAr(row.openingDebit) : "—"}</td>
                      <td className="px-2 py-1.5 text-left tabular-nums text-rose-700">{row.openingCredit ? formatNumberAr(row.openingCredit) : "—"}</td>
                    </>}
                    <td className="px-2 py-1.5 text-left tabular-nums text-emerald-700">{row.movementDebit ? formatNumberAr(row.movementDebit) : "—"}</td>
                    <td className="px-2 py-1.5 text-left tabular-nums text-rose-700">{row.movementCredit ? formatNumberAr(row.movementCredit) : "—"}</td>
                    {!movementOnly && <>
                      {/* A zero balance is a balance: «—» in this column reads as
                          "not calculated", which is exactly what an accountant
                          will ask about. */}
                      <td className="px-2 py-1.5 text-left tabular-nums font-medium text-emerald-800">{formatNumberAr(row.closingDebit ?? 0)}</td>
                      <td className="px-2 py-1.5 text-left tabular-nums font-medium text-rose-800">{formatNumberAr(row.closingCredit ?? 0)}</td>
                    </>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-100 font-bold text-slate-900">
                  <td className="px-2 py-2" colSpan={2}>{t("ui.total_3")}</td>
                  {!movementOnly && <>
                    <td className="px-2 py-2 text-left tabular-nums">{formatNumberAr(trialTotals.openingDebit)}</td>
                    <td className="px-2 py-2 text-left tabular-nums">{formatNumberAr(trialTotals.openingCredit)}</td>
                  </>}
                  <td className="px-2 py-2 text-left tabular-nums">{formatNumberAr(trialTotals.movementDebit)}</td>
                  <td className="px-2 py-2 text-left tabular-nums">{formatNumberAr(trialTotals.movementCredit)}</td>
                  {!movementOnly && <>
                    <td className="px-2 py-2 text-left tabular-nums">{formatNumberAr(trialTotals.closingDebit)}</td>
                    <td className="px-2 py-2 text-left tabular-nums">{formatNumberAr(trialTotals.closingCredit)}</td>
                  </>}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {deleteOpen && detail && (
        <JournalEntryDeleteDialog
          entry={detail}
          busy={deleteBusy}
          error={deleteError}
          onConfirm={(reason) => { void deleteEntry(reason); }}
          onClose={() => { setDeleteOpen(false); setDeleteError(""); }}
        />
      )}
    </div>
  );
}
