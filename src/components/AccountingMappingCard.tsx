"use client";

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";

type Account = { id: string; code: string; name: string; accountType: string };
type Treasury = { id: string; name: string; type: string; isActive: boolean; accountId: string | null };
type Category = { id: string; name: string; accountId: string | null };

/**
 * The link between cash boxes / expense categories and the ledger.
 *
 * A voucher posts to the account chosen here. An unlinked box is not refused:
 * the posting path falls back to its company's own cash account 1001, which is
 * what kept the books right while this screen still said «— غير مربوط —» with
 * nothing else. The screen now says that out loud, and says that linking moves
 * no money, so nobody reads the amber cell as a broken voucher.
 */
export default function AccountingMappingCard({ companies }: { companies: { id: string; name: string; nameAr?: string | null }[] }) {
  const { success: toastSuccess, error: toastError } = useToast();
  const { t } = useI18n();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? "");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [treasuries, setTreasuries] = useState<Treasury[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);

  const load = async (id: string) => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/accounting/mapping?companyId=${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t("ui.couldNotLoadTheMapping"));
      setAccounts(data.accounts ?? []);
      setTreasuries(data.treasuries ?? []);
      setCategories(data.categories ?? []);
    } catch (error) {
      toastError(error instanceof Error ? error.message : t("ui.couldNotLoadTheMapping"));
    } finally {
      setLoading(false);
    }
  };

  // The card can render before the company list arrives; adopt the first
  // company as soon as it does, so the tables are never silently empty.
  useEffect(() => {
    if (!companyId && companies.length > 0) setCompanyId(companies[0].id);
  }, [companies, companyId]);

  useEffect(() => { void load(companyId); }, [companyId]);

  const unlinked = treasuries.filter((box) => !box.accountId);

  const save = async (kind: "treasury" | "category", id: string, accountId: string) => {
    const res = await fetch("/api/accounting/mapping", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id, accountId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toastError(data?.error || t("ui.couldNotSaveTheMapping"));
      return;
    }
    toastSuccess(t("ui.accountLinkedNewVouchers"));
    if (kind === "treasury") setTreasuries((rows) => rows.map((r) => (r.id === id ? { ...r, accountId: accountId || null } : r)));
    else setCategories((rows) => rows.map((r) => (r.id === id ? { ...r, accountId: accountId || null } : r)));
  };

  const options = useMemo(
    () => accounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
    [accounts],
  );

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-bold text-slate-800">{t("ui.linkCashBoxesAndExpense")}</h2>
      <p className="mt-1 text-sm text-slate-600">
        {t("ui.everyCashVoucherPosts")}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor="company" className="text-sm text-slate-600">{t("common.company")}</label>
        <select id="company"
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          className="min-w-[180px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
          ))}
        </select>
        {loading && <span className="text-xs text-slate-500">{t("ui.loadingNow")}</span>}
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div>
          <h3 className="text-sm font-bold text-slate-700">{t("ui.cashBoxes")}</h3>
          <table className="mt-2 w-full">
            <thead>
              <tr className="bg-slate-50 text-xs text-slate-500">
                <th className="px-3 py-2 text-start">{t("ui.theCashBox")}</th>
                <th className="px-3 py-2 text-start">{t("ui.theAccount")}</th>
              </tr>
            </thead>
            <tbody>
              {treasuries.map((box) => (
                <tr key={box.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-sm">
                    {box.name}
                    {box.type === "BANK" ? <span className="ms-2 text-xs text-sky-600">{t("ui.bank")}</span> : null}
                    {!box.isActive ? <span className="ms-2 text-xs text-slate-400">{t("ui.suspended")}</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={box.accountId ?? ""}
                      onChange={(e) => void save("treasury", box.id, e.target.value)}
                      className={`w-full rounded-lg border px-2 py-1.5 text-sm ${box.accountId ? "border-slate-200" : "border-amber-400 bg-amber-50"}`}
                    >
                      <option value="">{t("ui.notLinked")}</option>
                      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
              {treasuries.length === 0 && <tr><td colSpan={2} className="px-3 py-3 text-sm text-slate-500">{t("ui.noCashBoxesForThisCompany")}</td></tr>}
            </tbody>
          </table>
          {/* «— غير مربوط —» alone read as «the voucher will be refused», and it
              was not: the posting path falls back to the company's own 1001. Say
              what actually happens instead of promising a refusal that never comes. */}
          {unlinked.length > 0 && (
            <p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs leading-relaxed text-amber-900">
              {t("ui.cashBoxWithoutAccountWarning", { p1: unlinked.map((box) => box.name).join("، ") })}
            </p>
          )}
        </div>

        <div>
          <h3 className="text-sm font-bold text-slate-700">{t("ui.expenseCategories")}</h3>
          <table className="mt-2 w-full">
            <thead>
              <tr className="bg-slate-50 text-xs text-slate-500">
                <th className="px-3 py-2 text-start">{t("ui.theCategory")}</th>
                <th className="px-3 py-2 text-start">{t("ui.expenseAccount")}</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-sm">{c.name}</td>
                  <td className="px-3 py-2">
                    <select
                      value={c.accountId ?? ""}
                      onChange={(e) => void save("category", c.id, e.target.value)}
                      className={`w-full rounded-lg border px-2 py-1.5 text-sm ${c.accountId ? "border-slate-200" : "border-amber-400 bg-amber-50"}`}
                    >
                      <option value="">{t("ui.notLinked")}</option>
                      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
              {categories.length === 0 && <tr><td colSpan={2} className="px-3 py-3 text-sm text-slate-500">{t("ui.noCategoriesForThisCompany")}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
