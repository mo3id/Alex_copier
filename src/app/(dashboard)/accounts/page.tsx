"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import { useConfirm, useToast } from "@/components/UIProvider";
import { formatNumberAr } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";

interface AccountRow {
  id: string;
  code: string;
  name: string;
  accountType: string;
  isActive: boolean;
  balance: number;
}

const TYPE_LABELS: Record<string, string> = {
  ASSET: "أصول",
  LIABILITY: "التزامات",
  EQUITY: "حقوق ملكية",
  REVENUE: "إيرادات",
  EXPENSE: "مصروفات",
};

export default function AccountsPage() {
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
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleteBlock, setDeleteBlock] = useState<{ code: string; name: string; message: string } | null>(null);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("ASSET");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    fetch("/api/companies")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (Array.isArray(data)) setCompanies(data);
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
      if (!res.ok) throw new Error(data?.error || "تعذر تحميل الحسابات");
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحميل الحسابات");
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
      if (!res.ok) throw new Error(data?.error || "تعذر إنشاء الحسابات");
      toast.success(data.message || "اتعملت الحسابات القياسية");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إنشاء الحسابات");
    } finally {
      setBusy(false);
    }
  };

  const addAccount = async () => {
    if (!companyId || !newCode.trim() || !newName.trim()) {
      toast.error("اكتب كود الحساب واسمه");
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
      if (!res.ok) throw new Error(data?.error || "تعذر إضافة الحساب");
      toast.success(`اتضاف الحساب ${newCode.trim()} — ${newName.trim()}`);
      setNewCode("");
      setNewName("");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إضافة الحساب");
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
      if (!res.ok) throw new Error(data?.error || "تعذر تحديث الحساب");
      toast.success("اتحدث الحساب");
      setRenaming(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر تحديث الحساب");
    } finally {
      setBusy(false);
    }
  };

  const deleteAccount = async (id: string, code: string, name: string) => {
    // Nothing deletes without naming the record and what happens to it.
    const ok = await confirmAction({
      title: `تأكيد حذف الحساب ${code} — ${name}`,
      message:
        "الحساب هيتشال من دليل الحسابات نهائيًا. الحسابات اللي عليها حركات مالية مش بتتحذف — النظام هيرفض ويقول الحركة اللي ماسكاه.",
    });
    if (!ok) return;
    setBusy(true);
    setDeleteBlock(null);
    try {
      const res = await fetch(`/api/accounts/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteBlock({ code, name, message: data?.error || "تعذر حذف الحساب." });
        return;
      }
      toast.success(data?.message || `تم حذف الحساب ${code}`);
      await load();
    } catch {
      setDeleteBlock({ code, name, message: "انقطع الاتصال أثناء الحذف. حدّث الصفحة وتأكد من حالة الحساب قبل إعادة المحاولة." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">دليل الحسابات</h1>
        <p className="mt-1 text-sm text-slate-600">
          حسابات كل شركة على حدة. زرار واحد بينشئ المجموعة القياسية اللي النظام بيدوّر عليها، وتقدر تضيف حساب أو تغيّر اسمه أو توقفه.
        </p>
      </div>

      {companies.length > 0 && <CompanyTabs companies={companies} value={companyId} onChange={setCompanyId} />}

      {!companyId ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600">اختر الشركة لعرض حساباتها.</p>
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
              إنشاء الحسابات القياسية
            </button>
            )}
            <a
              href="/accounts/opening-balances"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              الأرصدة الافتتاحية
            </a>
            {missingStandard && (
              <span className="text-xs text-amber-700">الشركة دي ملهاش حسابات لسه — الزرار بيعمل المجموعة القياسية مرة واحدة.</span>
            )}
          </div>

          <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-[120px_1fr_160px_auto]">
            <input
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder="الكود"
              value={newCode}
              onChange={(event) => setNewCode(event.target.value)}
            />
            <input
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder="اسم الحساب"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
            <select
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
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
              إضافة حساب
            </button>
            )}
          </div>

          {deleteBlock && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
              <div className="font-semibold">الحساب {deleteBlock.code} — {deleteBlock.name} لم يُحذف</div>
              <div className="mt-1 leading-relaxed">{deleteBlock.message}</div>
              <button type="button" className="mt-2 rounded border border-red-300 px-2 py-1 text-xs" onClick={() => setDeleteBlock(null)}>إغلاق</button>
            </div>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-start">الكود</th>
                  <th className="px-3 py-2 text-start">الاسم</th>
                  <th className="px-3 py-2 text-start">النوع</th>
                  <th className="px-3 py-2 text-start">الرصيد</th>
                  <th className="px-3 py-2 text-start">الحالة</th>
                  <th className="px-3 py-2 text-start">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">جاري التحميل...</td></tr>
                )}
                {!loading && accounts.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">مفيش حسابات لهذه الشركة بعد. اضغط «إنشاء الحسابات القياسية».</td></tr>
                )}
                {accounts.map((account) => (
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
                    <td className="px-3 py-2">{TYPE_LABELS[account.accountType] ?? account.accountType}</td>
                    <td className="px-3 py-2">{formatNumberAr(account.balance)}</td>
                    <td className="px-3 py-2">{account.isActive ? "نشط" : "موقوف"}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        {renaming?.id === account.id ? (
                          <>
                            <button
                              type="button"
                              className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-blue-700"
                              onClick={() => void patchAccount(account.id, { name: renaming.name })}
                            >
                              حفظ الاسم
                            </button>
                            <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => setRenaming(null)}>إلغاء</button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="rounded border border-slate-200 px-2 py-1 text-xs"
                            onClick={() => setRenaming({ id: account.id, name: account.name })}
                          >
                            تعديل الاسم
                          </button>
                        )}
                        <button
                          type="button"
                          className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-800"
                          onClick={() => void patchAccount(account.id, { isActive: !account.isActive })}
                        >
                          {account.isActive ? "إيقاف" : "تفعيل"}
                        </button>
                        <button
                          type="button"
                          className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700"
                          onClick={() => void deleteAccount(account.id, account.code, account.name)}
                        >
                          حذف
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
