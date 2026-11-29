"use client";

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import ExportButton from "@/components/ExportButton";
import PrinterLoader from "@/components/PrinterLoader";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import { Plus, Save, Trash2, X, Users, UserCheck, Percent, Wallet, TrendingUp } from "lucide-react";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useConfirm, useToast } from "@/components/UIProvider";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";

interface Company { id: string; name: string; nameAr?: string | null; isActive?: boolean; }

interface Investor {
  id: string;
  name: string;
  phone: string | null;
  companyId?: string | null;
  company?: { id: string; name: string; nameAr?: string | null } | null;
  investedAmount: number;
  ownershipPct: number | null;
  monthlyProfit: number;
  isActive: boolean;
  createdAt: string;
}

const emptyForm = {
  name: "",
  phone: "",
  companyId: "",
  investedAmount: "",
  ownershipPct: "",
  monthlyProfit: "",
};

const ALL_TAB = "";
const NO_COMPANY_TAB = "__no_company__";

export default function InvestorsPage() {
  const { t, dir } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess } = useToast();
  const [investors, setInvestors] = useState<Investor[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [search, setSearch] = useState("");
  const [companyTab, setCompanyTab] = useState<string>(ALL_TAB);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;

  const fetchAll = async () => {
    try {
      const [invRes, compRes] = await Promise.all([fetch("/api/investors"), fetch("/api/companies")]);
      const invData = await invRes.json();
      const compData = await compRes.json();
      setInvestors(Array.isArray(invData) ? invData : []);
      setCompanies(Array.isArray(compData) ? compData : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);
  const { refresh, refreshing } = useAutoRefresh(fetchAll, ["investors"]);

  useAutoAddForm(() => setShowForm(true));

  const activeCompanies = companies.filter((c) => c.isActive !== false);
  const companyName = (id: string | null | undefined): string => {
    if (!id) return "";
    const c = companies.find((x) => x.id === id);
    return c ? (c.nameAr || c.name) : id;
  };

  const baseFiltered = investors.filter(
    (i) => matchesQuery(i.name, search) || (Boolean(i.phone) && (i.phone ?? "").includes(search)),
  );

  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const i of baseFiltered) {
      const id = i.companyId ?? null;
      if (!id) counts[NO_COMPANY_TAB] = (counts[NO_COMPANY_TAB] ?? 0) + 1;
      else counts[id] = (counts[id] ?? 0) + 1;
    }
    return counts;
  }, [baseFiltered]);

  const filtered = baseFiltered.filter((i) => {
    if (!companyTab) return true;
    if (companyTab === NO_COMPANY_TAB) return !i.companyId;
    return i.companyId === companyTab;
  });

  const hasActiveFilters = search !== "" || companyTab !== "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const stats = useMemo(() => {
    const ownership = investors.reduce((sum, i) => sum + (i.ownershipPct ?? 0), 0);
    const totalInvested = investors.reduce((sum, i) => sum + (i.investedAmount || 0), 0);
    const totalMonthlyProfit = investors.reduce((sum, i) => sum + (i.monthlyProfit || 0), 0);
    return { total: investors.length, active: investors.filter((i) => i.isActive).length, ownership, totalInvested, totalMonthlyProfit };
  }, [investors]);

  const resetFilters = () => { setSearch(""); setCompanyTab(ALL_TAB); setPage(1); };
  const selectCompanyTab = (tab: string) => { setCompanyTab(tab); setPage(1); };

  const exportInvestors = () => ({
    headers: [
      t("investors.name"),
      t("customers.phone"),
      t("investors.company"),
      t("investors.investedAmount"),
      `${t("investors.ownershipPct")} %`,
      t("investors.monthlyProfit"),
    ],
    rows: filtered.map((i) => [
      i.name,
      i.phone || "",
      companyName(i.companyId) || (i.company?.nameAr || i.company?.name || ""),
      String(i.investedAmount ?? 0),
      i.ownershipPct == null ? "" : String(i.ownershipPct),
      String(i.monthlyProfit ?? 0),
    ]),
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    await fetch("/api/investors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: form.name,
        phone: form.phone || null,
        companyId: form.companyId, // required
        investedAmount: form.investedAmount ? parseFloat(form.investedAmount) : 0,
        ownershipPct: form.ownershipPct.trim() !== "" ? parseFloat(form.ownershipPct) : null, // optional
        monthlyProfit: form.monthlyProfit.trim() !== "" ? parseFloat(form.monthlyProfit) : 0,
      }),
    });
    setSaving(false);
    setForm(emptyForm);
    setShowForm(false);
    refresh();
    notifyDataChanged(["investors"]);
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmAction({ message: t("common.deleteConfirm") }))) return;
    await fetch(`/api/investors/${id}`, { method: "DELETE" });
    refresh();
    notifyDataChanged(["investors"]);
    toastSuccess(t("common.deletedSuccessfully"));
  };

  const setField = (field: string, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const money = (n: number) => (n || 0).toLocaleString("ar-EG");
  const inp = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className="space-y-5">
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-medium tracking-[0.2em] text-sky-600 uppercase">ERP</p>
            <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("investors.title")}</h1>
          </div>
          <button onClick={() => setShowForm(true)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"><Plus size={16} />{t("investors.addInvestor")}</button>
        </div>

        <StatsCards
          columns={3}
          stats={[
            { label: t("investors.stats.total"), value: stats.total.toLocaleString("ar-EG"), icon: <Users size={18} />, tone: "sky" },
            { label: t("investors.stats.active"), value: stats.active.toLocaleString("ar-EG"), icon: <UserCheck size={18} />, tone: "green" },
            { label: t("investors.stats.ownership"), value: `${stats.ownership.toLocaleString("ar-EG")}%`, icon: <Percent size={18} />, tone: "purple" },
            { label: t("investors.totalInvested"), value: `${money(stats.totalInvested)} ج.م`, icon: <Wallet size={18} />, tone: "amber" },
            { label: t("investors.totalMonthlyProfit"), value: `${money(stats.totalMonthlyProfit)} ج.م`, icon: <TrendingUp size={18} />, tone: "green" },
          ]}
        />

        <FormModal open={showForm} onClose={() => setShowForm(false)} title={t("investors.addInvestor")}>
          <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("investors.name")}</label><input type="text" placeholder={t("investors.name")} value={form.name} onChange={(e) => setField("name", e.target.value)} className={inp} required /></div>
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("customers.phone")}</label><input type="text" placeholder={t("customers.phone")} value={form.phone} onChange={(e) => setField("phone", e.target.value)} className={inp} /></div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-sm font-medium text-slate-700">{t("investors.company")} *</label>
              <select value={form.companyId} onChange={(e) => setField("companyId", e.target.value)} className={inp} required>
                <option value="">{t("investors.selectCompany")}</option>
                {activeCompanies.map((c) => (<option key={c.id} value={c.id}>{c.nameAr || c.name}</option>))}
              </select>
            </div>
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("investors.investedAmount")}</label><input type="number" min="0" step="0.01" placeholder="0.00" value={form.investedAmount} onChange={(e) => setField("investedAmount", e.target.value)} className={inp} required /></div>
            <div className="space-y-1.5"><label className="block text-sm font-medium text-slate-700">{t("investors.ownershipPct")} <span className="text-xs text-slate-400">({t("common.optional")})</span></label><input type="number" min="0" step="0.01" placeholder={t("investors.ownershipPct") + " %"} value={form.ownershipPct} onChange={(e) => setField("ownershipPct", e.target.value)} className={inp} /></div>
            <div className="space-y-1.5 md:col-span-2"><label className="block text-sm font-medium text-slate-700">{t("investors.monthlyProfit")} <span className="text-xs text-slate-400">({t("common.optional")})</span></label><input type="number" min="0" step="0.01" placeholder="0.00" value={form.monthlyProfit} onChange={(e) => setField("monthlyProfit", e.target.value)} className={inp} /></div>
            <div className="flex flex-col-reverse gap-3 pt-1 md:col-span-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"><X size={16} className="ms-1 inline-block" />{t("common.cancel")}</button>
              <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
            </div>
          </form>
        </FormModal>

        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          {/* Inner tabs: all investors + one tab per company. */}
          <div role="tablist" aria-label={t("investors.companyTabsLabel")} className="no-print flex flex-wrap items-center gap-1.5 border-b border-slate-200 p-3">
            <button type="button" role="tab" aria-selected={companyTab === ALL_TAB} onClick={() => selectCompanyTab(ALL_TAB)} className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${companyTab === ALL_TAB ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>
              {t("investors.allInvestors")} <span className="ms-1 text-xs opacity-80">({baseFiltered.length})</span>
            </button>
            {activeCompanies.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={companyTab === c.id} onClick={() => selectCompanyTab(c.id)} className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${companyTab === c.id ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>
                {c.nameAr || c.name} <span className="ms-1 text-xs opacity-80">({tabCounts[c.id] ?? 0})</span>
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
            <div className="w-full md:w-80 md:flex-none">
              <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t("investors.searchPlaceholder")} />
            </div>
            {hasActiveFilters && (<button onClick={resetFilters} className="text-sm text-gray-500 hover:text-gray-700 underline">{t("common.resetFilters")}</button>)}
            <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0">
              <RefreshButton onRefresh={refresh} refreshing={refreshing} />
              <ExportButton filename="investors" getExport={exportInvestors} disabled={filtered.length === 0} />
            </div>
          </div>

          {loading ? (
            <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8"><PrinterLoader size="md" label={t("common.loading")} /></div>
          ) : investors.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center"><p className="text-sm text-gray-400">{t("common.noData")}</p></div>
          ) : filtered.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center"><p className="text-sm text-gray-400">{t("common.noData")}</p></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.name")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.phone")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.company")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.investedAmount")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.ownershipPct")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.monthlyProfit")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {paged.map((investor) => (
                    <tr key={investor.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm font-medium">{investor.name}</td>
                      <td className="px-4 py-3 text-sm">{investor.phone || "—"}</td>
                      <td className="px-4 py-3 text-sm">{companyName(investor.companyId) || (investor.company?.nameAr || investor.company?.name || "—")}</td>
                      <td className="px-4 py-3 text-sm font-medium">{money(investor.investedAmount)} ج.م</td>
                      <td className="px-4 py-3 text-sm">{investor.ownershipPct == null ? "—" : `${investor.ownershipPct}%`}</td>
                      <td className="px-4 py-3 text-sm">{money(investor.monthlyProfit)} ج.م</td>
                      <td className="px-4 py-3"><button onClick={() => handleDelete(investor.id)} className="text-red-600 hover:text-red-800 text-sm"><Trash2 size={14} className="inline-block me-1" />{t("common.delete")}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filtered.length} pageSize={PAGE_SIZE} />
        </div>
      </div>
    </div>
  );
}
