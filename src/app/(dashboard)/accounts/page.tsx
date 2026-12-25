"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import { useConfirm, useToast } from "@/components/UIProvider";
import { formatNumberAr } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";
import { useI18n, type TFn } from "@/i18n/context";
import ExportButton from "@/components/ExportButton";
import Pagination from "@/components/Pagination";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { Printer, Scale } from "lucide-react";
import { SectionIcon } from "@/components/design/PageSurface";

interface AccountRow {
  id: string;
  code: string;
  name: string;
  accountType: string;
  isActive: boolean;
  balance: number;
}

const TYPE_LABELS = (t: TFn): Record<string, string> => ({
  ASSET: t("ui.assets"),
  LIABILITY: t("ui.liabilities"),
  EQUITY: t("ui.equity"),
  REVENUE: t("ui.revenue"),
  EXPENSE: t("ui.expenses"),
});

export default function AccountsPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const confirmAction = useConfirm();
  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  // The chart of accounts is readable by roles that may not write to it, so
  // creating the standard set, adding an account and renaming one follow the
  // companies matrix the API already enforces.
  const { canAct } = usePermissions();
  const canAdd = canAct("companies", "add");
  const canEdit = canAct("companies", "edit");
  const [companyId, setCompanyId] = useState("");
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  // The chart is the longest table in the app (500+ accounts), so it pages like
  // every other table; print and export still take the whole chart.
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteBlock, setDeleteBlock] = useState<{ code: string; name: string; message: string } | null>(null);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("ASSET");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  // Searching a chart of 30+ accounts by code or name is how an accountant
  // finds one while a customer is on the phone; the type filter narrows a
  // whole statement section.
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  useEffect(() => {
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) {
          setCompanies(data);
          // A page that opens with no company selected leaves its own print
          // button disabled, which reads as «the print does not work». The first
          // company is the one the tabs show, so it is the one the page starts
          // on (B8).
          setCompanyId((current) => current || data[0]?.id || "");
        }
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (!companyId) {
      setAccounts([]);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/accounts?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t("ui.couldNotLoadTheAccounts"));
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("ui.couldNotLoadTheAccounts"));
    } finally {
      setLoading(false);
    }
  }, [companyId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const missingStandard = useMemo(() => accounts.length === 0, [accounts]);

  const seed = async () => {
    if (!companyId) return;
    setBusy(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, action: "seed" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t("ui.couldNotCreateTheAccounts"));
      toast.success(data.message || t("ui.theStandardAccountsWereCreated"));
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("ui.couldNotCreateTheAccounts"));
    } finally {
      setBusy(false);
    }
  };

  const addAccount = async () => {
    if (!companyId || !newCode.trim() || !newName.trim()) {
      toast.error(t("ui.enterTheAccountCodeAnd"));
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, code: newCode.trim(), name: newName.trim(), accountType: newType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t("ui.couldNotAddTheAccount"));
      toast.success(t("ui.accountP1P2WasAdded", { p1: newCode.trim(), p2: newName.trim() }));
      setNewCode("");
      setNewName("");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("ui.couldNotAddTheAccount"));
    } finally {
      setBusy(false);
    }
  };

  const patchAccount = async (id: string, patch: { name?: string; isActive?: boolean }) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/accounts/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t("ui.couldNotUpdateTheAccount"));
      toast.success(t("ui.theAccountWasUpdated"));
      setRenaming(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("ui.couldNotUpdateTheAccount"));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Pausing an account is a books change, not a view preference: the account
   * disappears from every picker and from automatic posting. It asked nothing
   * before, so one wrong click on a list row quietly took an account out of
   * use. It now asks, names the account, and says what happens to its history.
   */
  const toggleAccountActive = async (account: AccountRow) => {
    const pausing = account.isActive;
    const ok = await confirmAction({
      title: pausing
        ? t("ui.confirmPausingAccountP1P2", { p1: account.code, p2: account.name })
        : t("ui.confirmActivatingAccountP1P2", { p1: account.code, p2: account.name }),
      message: pausing ? t("ui.pausingAnAccountHidesIt") : t("ui.activatingAnAccountBringsIt"),
      confirmLabel: pausing ? t("ui.deactivate") : t("ui.activate"),
      cancelLabel: t("ui.back"),
      dismissOnBackdrop: false,
    });
    if (!ok) return;
    await patchAccount(account.id, { isActive: !account.isActive });
  };

  const deleteAccount = async (id: string, code: string, name: string) => {
    // Nothing deletes without naming the record and what happens to it.
    const ok = await confirmAction({
      title: t("ui.confirmDeletingAccountP1P2", { p1: code, p2: name }),
      message:
        t("ui.theAccountWillBeRemoved"),
    });
    if (!ok) return;
    setBusy(true);
    setDeleteBlock(null);
    try {
      const res = await fetch(`/api/accounts/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteBlock({ code, name, message: data?.error || t("ui.couldNotDeleteTheAccount") });
        return;
      }
      toast.success(data?.message || t("ui.accountP1WasDeleted", { p1: code }));
      await load();
    } catch {
      setDeleteBlock({ code, name, message: t("ui.theConnectionDroppedDuringThe") });
    } finally {
      setBusy(false);
    }
  };

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return accounts.filter((account) => {
      if (typeFilter && account.accountType !== typeFilter) return false;
      if (!needle) return true;
      return (
        account.code.toLowerCase().includes(needle) ||
        account.name.toLowerCase().includes(needle)
      );
    });
  }, [accounts, search, typeFilter]);

  // Momen's rule: every page with a table prints and exports. The chart of
  // accounts had neither — the only way to hand an auditor the accounts was a
  // screenshot.
  const printAccounts = async () => {
    const types = TYPE_LABELS(t);
    const headers = [t("ui.code"), t("ui.accountName"), t("ui.type"), t("ui.balance"), t("ui.status")];
    const body = filtered.map((account) => [
      account.code,
      account.name,
      types[account.accountType] ?? account.accountType,
      formatNumberAr(account.balance),
      account.isActive ? t("ui.active") : t("ui.paused"),
    ]);
    const companyName = companies.find((company) => company.id === companyId)?.name ?? "";
    await printHtmlDocument(
      buildPrintTable(t("ui.chartOfAccounts"), headers, body, locale, [
        { label: t("ui.company"), value: companyName },
        { label: t("ui.rowsPrinted"), value: String(filtered.length) },
      ]),
      t("ui.chartOfAccounts"),
    );
  };

  const exportAccounts = () => {
    const types = TYPE_LABELS(t);
    return {
      headers: [t("ui.code"), t("ui.accountName"), t("ui.type"), t("ui.balance"), t("ui.status")],
      rows: filtered.map((account) => [
        account.code,
        account.name,
        types[account.accountType] ?? account.accountType,
        formatNumberAr(account.balance),
        account.isActive ? t("ui.active") : t("ui.paused"),
      ]),
    };
  };

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedAccounts = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl flex items-center gap-2"><SectionIcon section="discrepancies" size="sm" />{t("ui.chartOfAccounts")}</h1>
        <p className="mt-1 text-sm text-slate-600">
          {t("ui.eachCompanyHasItsOwn")}
        </p>
      </div>

      {companies.length > 0 && <CompanyTabs companies={companies} value={companyId} onChange={setCompanyId} showAll={false} />}

      {!companyId ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">{t("ui.chooseTheCompanyToSee")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {canAdd && (
            <button
              type="button"
              onClick={() => void seed()}
              disabled={busy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {t("ui.createTheStandardAccounts")}
            </button>
            )}
            {/* The opening-balances screen has no sidebar entry: this button is
                the way in, so it has to read as an action and say what it is for,
                not sit as a plain outline among the toolbar buttons. */}
            <Link
              href="/accounts/opening-balances"
              title={t("ui.openingBalancesHint")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100"
            >
              <Scale size={15} />
              {t("ui.openingBalances")}
            </Link>
            {missingStandard && (
              <span className="text-xs text-amber-700">{t("ui.thisCompanyHasNoAccounts")}</span>
            )}
            <span className="text-xs text-slate-500">{t("ui.openingBalancesWhereToFindIt")}</span>
            <div className="ms-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void printAccounts()}
                disabled={filtered.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                <Printer size={15} /> {t("ui.print")}
              </button>
              <ExportButton filename="chart-of-accounts" getExport={exportAccounts} disabled={filtered.length === 0} />
            </div>
          </div>

          <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[120px_1fr_160px_auto]">
            <input
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder={t("ui.code")}
              value={newCode}
              onChange={(event) => setNewCode(event.target.value)}
            />
            <input
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder={t("ui.accountName")}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
            <select
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              value={newType}
              onChange={(event) => setNewType(event.target.value)}
            >
              {Object.entries(TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            {canAdd && (
            <button
              type="button"
              onClick={() => void addAccount()}
              disabled={busy}
              className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
            >
              {t("ui.addAnAccount")}
            </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
            <input
              className="min-w-[220px] flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder="ابحث بالكود أو اسم الحساب..."
              value={search}
              onChange={(event) => { setSearch(event.target.value); setPage(1); }}
            />
            <select
              className="min-w-[150px] rounded-lg border border-gray-300 px-3 py-2 text-sm"
              value={typeFilter}
              onChange={(event) => { setTypeFilter(event.target.value); setPage(1); }}
            >
              <option value="">كل الأنواع</option>
              {Object.entries(TYPE_LABELS(t)).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
            <span className="text-xs text-slate-500">عرض {filtered.length} من {accounts.length}</span>
            {(search || typeFilter) && (
              <button
                type="button"
                onClick={() => { setSearch(""); setTypeFilter(""); setPage(1); }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >مسح الفلاتر</button>
            )}
          </div>

          {deleteBlock && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
              <div className="font-semibold">{t("ui.accountP1P2WasNot", { p1: deleteBlock.code, p2: deleteBlock.name })}</div>
              <div className="mt-1 leading-relaxed">{deleteBlock.message}</div>
              <button type="button" className="mt-2 rounded border border-red-300 px-2 py-1 text-xs" onClick={() => setDeleteBlock(null)}>{t("ui.close")}</button>
            </div>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-start">{t("ui.code")}</th>
                  <th className="px-3 py-2 text-start">{t("ui.name")}</th>
                  <th className="px-3 py-2 text-start">{t("ui.type")}</th>
                  <th className="px-3 py-2 text-start">{t("ui.balance")}</th>
                  <th className="px-3 py-2 text-start">{t("ui.status")}</th>
                  <th className="px-3 py-2 text-start">{t("ui.actions_2")}</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">{t("ui.loading")}</td></tr>
                )}
                {!loading && accounts.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">{t("ui.thisCompanyHasNoAccounts_2")}</td></tr>
                )}
                {pagedAccounts.map((account) => (
                  <tr key={account.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-mono">{account.code}</td>
                    <td className="px-3 py-2">
                      {renaming?.id === account.id ? (
                        <input
                          className="w-full rounded border border-gray-300 px-2 py-1 text-sm"
                          value={renaming.name}
                          onChange={(event) => setRenaming({ id: account.id, name: event.target.value })}
                        />
                      ) : (
                        account.name
                      )}
                    </td>
                    <td className="px-3 py-2">{TYPE_LABELS(t)[account.accountType] ?? account.accountType}</td>
                    <td className="px-3 py-2">{formatNumberAr(account.balance)}</td>
                    <td className="px-3 py-2">{account.isActive ? t("ui.active") : t("ui.paused")}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        {renaming?.id === account.id ? (
                          <>
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                              onClick={() => void patchAccount(account.id, { name: renaming.name })}
                            >
                              {t("ui.saveTheName")}
                            </button>
                            <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => setRenaming(null)}>{t("ui.cancel")}</button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="rounded border border-slate-200 px-2 py-1 text-xs"
                            onClick={() => setRenaming({ id: account.id, name: account.name })}
                          >
                            {t("ui.rename")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                          onClick={() => void toggleAccountActive(account)}
                        >
                          {account.isActive ? t("ui.deactivate") : t("ui.activate")}
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100"
                          onClick={() => void deleteAccount(account.id, account.code, account.name)}
                        >
                          {t("ui.delete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            totalPages={totalPages}
            onPageChange={setPage}
            totalItems={accounts.length}
            pageSize={PAGE_SIZE}
            showSummaryWhenSinglePage
          />
        </>
      )}
    </div>
  );
}
