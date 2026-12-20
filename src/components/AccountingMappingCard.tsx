"use client";

import { useEffect, useMemo, useState } from "react";
import { useToast } from "@/components/UIProvider";
<<<<<<< HEAD
import { useI18n } from "@/i18n/context";
=======
>>>>>>> md/main

type Account = { id: string; code: string; name: string; accountType: string };
type Treasury = { id: string; name: string; type: string; isActive: boolean; accountId: string | null };
type Category = { id: string; name: string; accountId: string | null };

/**
 * The link between cash boxes / expense categories and the ledger. A voucher
 * posts to the account chosen here; with no account it is refused, so this is
 * the screen that makes the books and the boxes agree.
 */
export default function AccountingMappingCard({ companies }: { companies: { id: string; name: string; nameAr?: string | null }[] }) {
  const { success: toastSuccess, error: toastError } = useToast();
<<<<<<< HEAD
  const { t } = useI18n();
=======
>>>>>>> md/main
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
<<<<<<< HEAD
      if (!res.ok) throw new Error(data?.error || t("ui.couldNotLoadTheMapping"));
=======
      if (!res.ok) throw new Error(data?.error || "تعذر تحميل الربط");
>>>>>>> md/main
      setAccounts(data.accounts ?? []);
      setTreasuries(data.treasuries ?? []);
      setCategories(data.categories ?? []);
    } catch (error) {
<<<<<<< HEAD
      toastError(error instanceof Error ? error.message : t("ui.couldNotLoadTheMapping"));
=======
      toastError(error instanceof Error ? error.message : "تعذر تحميل الربط");
>>>>>>> md/main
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

  const save = async (kind: "treasury" | "category", id: string, accountId: string) => {
    const res = await fetch("/api/accounting/mapping", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id, accountId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
<<<<<<< HEAD
      toastError(data?.error || t("ui.couldNotSaveTheMapping"));
      return;
    }
    toastSuccess(t("ui.accountLinkedNewVouchers"));
=======
      toastError(data?.error || "تعذر حفظ الربط");
      return;
    }
    toastSuccess("تم ربط الحساب — الأذون الجديدة هتترحّل عليه.");
>>>>>>> md/main
    if (kind === "treasury") setTreasuries((rows) => rows.map((r) => (r.id === id ? { ...r, accountId: accountId || null } : r)));
    else setCategories((rows) => rows.map((r) => (r.id === id ? { ...r, accountId: accountId || null } : r)));
  };

  const options = useMemo(
    () => accounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.name}` })),
    [accounts],
  );

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
<<<<<<< HEAD
      <h2 className="text-base font-bold text-slate-800">{t("ui.linkCashBoxesAndExpense")}</h2>
      <p className="mt-1 text-sm text-slate-600">
        {t("ui.everyCashVoucherPosts")}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-600">{t("common.company")}</label>
=======
      <h2 className="text-base font-bold text-slate-800">ربط الخزائن وتصنيفات المصروفات بحسابات الدليل</h2>
      <p className="mt-1 text-sm text-slate-600">
        كل إذن خزينة بيتحوّل قيدًا على الحساب المختار هنا. الخزينة من غير حساب، أو تصنيف المصروف من غير حساب، الإذن بيترفض برسالة بتقول الحساب الناقص.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <label className="text-sm text-slate-600">الشركة</label>
>>>>>>> md/main
        <select
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
        >
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
          ))}
        </select>
<<<<<<< HEAD
        {loading && <span className="text-xs text-slate-500">{t("ui.loadingNow")}</span>}
=======
        {loading && <span className="text-xs text-slate-500">جاري التحميل…</span>}
>>>>>>> md/main
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-2">
        <div>
<<<<<<< HEAD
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
=======
          <h3 className="text-sm font-bold text-slate-700">الخزائن</h3>
          <table className="mt-2 w-full">
            <thead>
              <tr className="bg-slate-50 text-xs text-slate-500">
                <th className="px-3 py-2 text-start">الخزينة</th>
                <th className="px-3 py-2 text-start">الحساب</th>
              </tr>
            </thead>
            <tbody>
              {treasuries.map((t) => (
                <tr key={t.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-sm">
                    {t.name}
                    {t.type === "BANK" ? <span className="ms-2 text-xs text-sky-600">بنك</span> : null}
                    {!t.isActive ? <span className="ms-2 text-xs text-slate-400">موقوفة</span> : null}
                  </td>
                  <td className="px-3 py-2">
                    <select
                      value={t.accountId ?? ""}
                      onChange={(e) => void save("treasury", t.id, e.target.value)}
                      className={`w-full rounded-lg border px-2 py-1.5 text-sm ${t.accountId ? "border-slate-200" : "border-amber-400 bg-amber-50"}`}
                    >
                      <option value="">— غير مربوط —</option>
>>>>>>> md/main
                      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
<<<<<<< HEAD
              {treasuries.length === 0 && <tr><td colSpan={2} className="px-3 py-3 text-sm text-slate-500">{t("ui.noCashBoxesForThisCompany")}</td></tr>}
=======
              {treasuries.length === 0 && <tr><td colSpan={2} className="px-3 py-3 text-sm text-slate-500">لا توجد خزائن لهذه الشركة.</td></tr>}
>>>>>>> md/main
            </tbody>
          </table>
        </div>

        <div>
<<<<<<< HEAD
          <h3 className="text-sm font-bold text-slate-700">{t("ui.expenseCategories")}</h3>
          <table className="mt-2 w-full">
            <thead>
              <tr className="bg-slate-50 text-xs text-slate-500">
                <th className="px-3 py-2 text-start">{t("ui.theCategory")}</th>
                <th className="px-3 py-2 text-start">{t("ui.expenseAccount")}</th>
=======
          <h3 className="text-sm font-bold text-slate-700">تصنيفات المصروفات</h3>
          <table className="mt-2 w-full">
            <thead>
              <tr className="bg-slate-50 text-xs text-slate-500">
                <th className="px-3 py-2 text-start">التصنيف</th>
                <th className="px-3 py-2 text-start">حساب المصروف</th>
>>>>>>> md/main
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
<<<<<<< HEAD
                      <option value="">{t("ui.notLinked")}</option>
=======
                      <option value="">— غير مربوط —</option>
>>>>>>> md/main
                      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
<<<<<<< HEAD
              {categories.length === 0 && <tr><td colSpan={2} className="px-3 py-3 text-sm text-slate-500">{t("ui.noCategoriesForThisCompany")}</td></tr>}
=======
              {categories.length === 0 && <tr><td colSpan={2} className="px-3 py-3 text-sm text-slate-500">لا توجد تصنيفات لهذه الشركة.</td></tr>}
>>>>>>> md/main
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
