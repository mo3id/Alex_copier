"use client";

import { useEffect, useState } from "react";
import { useSessionUser } from "@/components/SessionUserProvider";
import { useRouter } from "next/navigation";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import { apiErrorMessage } from "@/lib/api-client";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useToast, useConfirm } from "@/components/UIProvider";
import { FileText, Pencil, Plus, Save, Trash2, Eraser, Building2, TrendingUp, TrendingDown, Wallet, Archive } from "lucide-react";
import FormModal from "@/components/FormModal";
import StatsCards from "@/components/StatsCards";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import RowAction from "@/components/RowAction";
import { formatNumberAr, formatSignedMoneyAr } from "@/lib/format-number";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface CompanyData {
  id: string;
  name: string;
  nameAr: string | null;
  taxNumber?: string | null;
  logoUrl?: string | null;
  tradeRegister?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  archivedAt?: string | null;
  totalSales: number;
  totalPurchases: number;
  costOfGoodsSold?: number;
  cogsSource?: "ledger" | "purchases";
  totalExpenses: number;
  salesReturns: number;
  purchaseReturns: number;
  totalSettlements: number;
  netProfit: number;
  counts: {
    salesOrders: number;
    purchaseOrders: number;
  };
}

const COMPANY_ICONS: Record<string, string> = {
  "شركة جملة آلات": "🖨️",
  "شركة جملة قطع غيار": "🔧",
  "شركة القطاعي": "⚡",
};

const emptyForm = {
  name: "",
  nameAr: "",
  taxNumber: "",
  tradeRegister: "",
  address: "",
  phone: "",
  email: "",
  logoUrl: "",
};

export default function CompaniesPage() {
  const sessionUser = useSessionUser();
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const isGeneralManager = (session?.user as { role?: string } | undefined)?.role === "GENERAL_MANAGER";
  const { t, dir } = useI18n();
  const router = useRouter();

  const [companies, setCompanies] = useState<CompanyData[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [resettingId, setResettingId] = useState<string | null>(null);
  // A deployment can still lock the per-company wipe out (ENABLE_COMPANY_RESET=0).
  const [resetEnabled, setResetEnabled] = useState(true);
  const [resetTarget, setResetTarget] = useState<CompanyData | null>(null);
  /** What the reset will delete and what it keeps, read before the dialog shows it. */
  const [resetPreview, setResetPreview] = useState<{ willClear: Record<string, number>; willKeep: Record<string, number> } | null>(null);
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetError, setResetError] = useState("");
  const { success: toastSuccess, error: toastError } = useToast();
  const confirmAction = useConfirm();

  const fetchCompanies = () => {
    fetch("/api/companies?withFinance=1", { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        setCompanies(Array.isArray(data) ? data : []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  };

  useEffect(() => {
    fetchCompanies();
  }, []);

  useEffect(() => {
    if (!isGeneralManager) return;
    let cancelled = false;
    fetch("/api/data-reset", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled) return;
        if (typeof data?.companyEnabled === "boolean") setResetEnabled(data.companyEnabled);
        else if (typeof data?.enabled === "boolean") setResetEnabled(data.enabled);
      })
      // A failed probe leaves the button usable; the POST guard is the real check.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const { refresh, refreshing } = useAutoRefresh(fetchCompanies, ["companies", "expenses"]);

  useAutoAddForm(() => setShowForm(true));

  const totalSales = companies.reduce((s, c) => s + c.totalSales, 0);
  const totalCogs = companies.reduce((s, c) => s + (c.costOfGoodsSold ?? c.totalPurchases), 0);
  const totalExpenses = companies.reduce((s, c) => s + (c.totalExpenses || 0), 0);
  const totalNetProfit = companies.reduce((s, c) => s + c.netProfit, 0);

  // The cards show one company's figures at a time; the workbook carries the
  // same numbers for every company on screen so the client can total them.
  const getExport = () => ({
    headers: [
      t("companies.name"),
      t("companies.taxNumber"),
      t("customers.phone"),
      t("companies.revenue"),
      t("ui.costOfGoodsSold"),
      t("companies.expenses"),
      t("companies.netProfit"),
    ],
    rows: filtered.map((company) => [
      company.nameAr || company.name,
      company.taxNumber || "",
      company.phone || "",
      String(company.totalSales || 0),
      String(company.costOfGoodsSold ?? company.totalPurchases ?? 0),
      String(company.totalExpenses || 0),
      String(company.netProfit || 0),
    ]),
    columnTypes: ["text", "text", "text", "number", "number", "number", "number"] as ("text" | "number")[],
  });

  const filtered = companies.filter((c) =>
    matchesQuery(c.name, search) ||
    (Boolean(c.nameAr) && matchesQuery(c.nameAr || "", search))
  );

  const openCreate = () => {
    setForm(emptyForm);
    setEditingId(null);
    setError("");
    setShowForm(!showForm);
  };

  const openEdit = (company: CompanyData) => {
    setForm({
      name: company.name,
      nameAr: company.nameAr || "",
      taxNumber: company.taxNumber || "",
      tradeRegister: company.tradeRegister || "",
      address: company.address || "",
      phone: company.phone || "",
      email: company.email || "",
      logoUrl: company.logoUrl || "",
    });
    setEditingId(company.id);
    setError("");
    setShowForm(true);
  };

  /** Upload the logo once, keep the returned URL on the form until it is saved. */
  const [logoBusy, setLogoBusy] = useState(false);
  const uploadLogo = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      setError("حجم الشعار أكبر من 2 ميجا — استخدم صورة أصغر.");
      return;
    }
    if (!/^image\/(png|jpe?g|webp|svg\+xml)$/i.test(file.type)) {
      setError("الشعار لازم يكون صورة PNG أو JPG أو WEBP أو SVG.");
      return;
    }
    setLogoBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.url) {
        setError(apiErrorMessage(data, t));
        return;
      }
      setForm((current) => ({ ...current, logoUrl: String(data.url) }));
    } finally {
      setLogoBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch(editingId ? `/api/companies/${editingId}` : "/api/companies", {
        method: editingId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(apiErrorMessage(data, t));
        return;
      }
      setShowForm(false);
      setForm(emptyForm);
      setEditingId(null);
      refresh();
      notifyDataChanged(["companies"]);
      toastSuccess(t("common.savedSuccessfully"));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const company = companies.find((c) => c.id === id);
    if (
      !(await confirmAction({
        title: `${t("common.delete")}: ${company?.name || id}`,
        message: t("companies.deleteConfirm"),
      }))
    )
      return;
    const res = await fetch(`/api/companies/${id}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toastError(apiErrorMessage(data, t));
      return;
    }
    refresh();
    notifyDataChanged(["companies"]);
    toastSuccess(t("common.deletedSuccessfully"));
  };

  const handleArchive = async (id: string, archived: boolean) => {
    const company = companies.find((c) => c.id === id);
    const ok = await confirmAction({
      // The Arabic name is the one the user knows the company by; falling back
      // to the record id put a cuid in the dialog for any company with no
      // English name.
      title: archived
        ? `أرشفة: ${company?.nameAr || company?.name || "الشركة"}`
        : `إلغاء أرشفة: ${company?.nameAr || company?.name || "الشركة"}`,
      message: archived
        ? t("ui.theCompanyWillDisappearFrom")
        : t("ui.theCompanyWillAppearIn"),
      confirmLabel: archived ? t("ui.archive_2") : t("ui.unarchive"),
    });
    if (!ok) return;
    const res = await fetch(`/api/companies/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      // A gateway error can arrive after the write already landed. Asking the
      // server what the company looks like now is the only way to know, and it
      // stops the person clicking a destructive action twice.
      const check = await fetch(`/api/companies?withFinance=1&includeArchived=1`, { cache: "no-store" })
        .then((r) => r.json())
        .catch(() => null);
      const list = Array.isArray(check) ? check : check?.companies ?? [];
      const now = list.find((c: CompanyData) => c.id === id);
      if (Boolean(now?.archivedAt) === archived) {
        refresh();
        notifyDataChanged(["companies"]);
        toastSuccess(archived ? t("ui.archivedTheCompanyLeftThe") : t("ui.theCompanyWasUnarchived"));
        return;
      }
      toastError(apiErrorMessage(data, t));
      return;
    }
    refresh();
    notifyDataChanged(["companies"]);
    toastSuccess(archived ? t("ui.archivedTheCompanyLeftThe") : t("ui.theCompanyWasUnarchived"));
  };

  useEffect(() => {
    if (!resetTarget) {
      setResetPreview(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/companies/${resetTarget.id}/reset-transactions`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.willClear) {
          setResetPreview({ willClear: data.willClear, willKeep: data.willKeep ?? {} });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [resetTarget]);

  const handleReset = async () => {
    const company = resetTarget;
    if (!company || resettingId) return;

    // The server requires the company name echoed back, so this cannot be a
    // single stray click.
    if (resetConfirm.trim() !== company.name.trim()) {
      setResetError(t("companies.resetData.confirmMismatch"));
      return;
    }

    setResettingId(company.id);
    setResetError("");
    try {
      const res = await fetch(`/api/companies/${company.id}/reset-transactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: resetConfirm.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(apiErrorMessage(data, t, "companies.resetData.failed"));
        setResetError(apiErrorMessage(data, t, "companies.resetData.failed"));
        return;
      }
      setResetTarget(null);
      setResetConfirm("");
      refresh();
      notifyDataChanged(["companies"]);
      toastSuccess(t("companies.resetData.success"));
    } catch {
      toastError(t("companies.resetData.failed"));
    } finally {
      setResettingId(null);
    }
  };

  if (loading) {
    return (
      <div dir={dir} className="flex min-h-[50vh] items-center justify-center px-4">
        <PrinterLoader size="md" label={t("common.loading")} />
      </div>
    );
  }

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm ${SECTION_THEME.companyTreasury.surface} ${SECTION_THEME.companyTreasury.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="companyTreasury" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("companies.title")}</h1>
          </div>
          <p className="text-gray-500 mt-1">{t("companies.overview")}</p>
        </div>
        <button
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
        >
          <Plus size={16} />{t("companies.addCompany")}
        </button>
      </div>

      {/* T39: purchases (cost of goods) and operating expenses are two
          separate cards. Net profit still subtracts both, so the three
          figures add up on screen. */}
      <StatsCards
        section="companyTreasury"
        columns={5}
        stats={[
          {
            label: t("companies.statsCount"),
            value: formatNumberAr(filtered.length),
            sub: `${t("pagination.of")} ${formatNumberAr(companies.length)}`,
            icon: <Building2 size={18} />,
            tone: "sky",
          },
          {
            label: t("companies.revenue"),
            value: t("ui.p1Egp", { p1: formatNumberAr(totalSales) }),
            icon: <TrendingUp size={18} />,
            tone: "green",
          },
          {
            label: t("ui.costOfGoodsSold"),
            value: t("ui.p1Egp", { p1: formatNumberAr(totalCogs) }),
            icon: <TrendingDown size={18} />,
            tone: "amber",
          },
          {
            label: t("ui.operatingExpenses"),
            value: t("ui.p1Egp", { p1: formatNumberAr(totalExpenses) }),
            icon: <TrendingDown size={18} />,
            tone: "red",
          },
          {
            label: t("companies.netProfit"),
            value: t("ui.p1Egp", { p1: formatNumberAr(totalNetProfit) }),
            icon: <Wallet size={18} />,
            tone: totalNetProfit >= 0 ? "emerald" : "rose",
          },
        ]}
      />

      {(error) && (
        <div
          className={`mb-4 flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
            error ? "border-red-200 bg-red-50 text-red-700" : "border-green-200 bg-green-50 text-green-800"
          }`}
          role="status"
        >
          <span>{error}</span>
          <button onClick={() => { setError(""); }} aria-label={t("common.close")} className="text-inherit">✕</button>
        </div>
      )}

      <FormModal open={showForm} onClose={() => { setShowForm(false); setEditingId(null); }} title={editingId ? t("companies.editCompany") : t("companies.addCompany")} wide>
        <form noValidate onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(
            [
              ["name", t("companies.legalName")],
              ["nameAr", t("companies.tradeName")],
              ["taxNumber", t("companies.taxNumber")],
              ["tradeRegister", t("companies.tradeRegister")],
              ["phone", t("common.phone")],
              ["email", t("customers.email")],
            ] as const
          ).map(([field, label]) => (
            <div key={field} className="space-y-1.5">
              <label className="block text-sm font-medium text-slate-700" htmlFor={`company-field-${field}`}>{label}</label>
              <input id={`company-field-${field}`}
                type={field === "email" ? "email" : "text"}
                value={form[field]}
                onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                required={field === "name"}
              />
            </div>
          ))}
          {/* The logo printed on every document this company issues. Empty
              means nothing is printed — never a placeholder. */}
          <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
            <label className="block text-sm font-medium text-slate-700" htmlFor="company-logo">{t("companies.logo")}</label>
            <div className="flex flex-wrap items-center gap-3">
              {form.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={form.logoUrl} alt={t("companies.logo")} className="h-14 w-auto max-w-[160px] rounded border border-gray-200 bg-white object-contain p-1" />
              ) : (
                <span className="text-xs text-slate-500">{t("companies.noLogo")}</span>
              )}
              <input
                id="company-logo"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                disabled={logoBusy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadLogo(file);
                }}
                className="text-xs"
              />
              {form.logoUrl && (
                <button type="button" onClick={() => setForm({ ...form, logoUrl: "" })} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
                  {t("companies.removeLogo")}
                </button>
              )}
              {logoBusy && <span className="text-xs text-slate-500">{t("common.loading")}</span>}
            </div>
          </div>
          <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
            <label className="block text-sm font-medium text-slate-700" htmlFor="company-field-2">{t("customers.address")}</label>
            <input id="company-field-2"
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="md:col-span-2 lg:col-span-3 flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
            <button type="button" onClick={() => { setShowForm(false); setEditingId(null); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
          </div>
        </form>
      </FormModal>

      {/* Destructive reset: the company name has to be typed, which is what makes
          this safe to leave enabled. */}
      {resetTarget && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/55 p-3"
          onClick={() => {
            if (resettingId) return;
            setResetTarget(null);
            setResetConfirm("");
            setResetError("");
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-gradient-to-r from-amber-50 to-orange-50 px-5 pb-4 pt-5">
              <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                <Eraser size={18} className="text-amber-600" />
                {t("companies.resetData.confirmTitle")}
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                {t("companies.resetData.confirmMessage")}
              </p>
            </div>

            <div className="space-y-3 px-5 py-4">
              {resetPreview && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                  <p className="font-semibold text-slate-800">{t("companies.resetData.countsTitle")}</p>
                  <p>
                    {t("companies.resetData.countsClear")}: {Object.entries(resetPreview.willClear)
                      .filter(([, value]) => value > 0)
                      .map(([key, value]) => `${t(`companies.resetData.items.${key}`)} ${value}`)
                      .join(" · ") || t("companies.resetData.countsNone")}
                  </p>
                  <p className="text-emerald-800">
                    {t("companies.resetData.countsKeep")}: {Object.entries(resetPreview.willKeep)
                      .filter(([, value]) => value > 0)
                      .map(([key, value]) => `${t(`companies.resetData.items.${key}`)} ${value}`)
                      .join(" · ")}
                  </p>
                </div>
              )}
              {/*
                The refusal used to arrive only after the accountant typed the
                company name: the dialog offered a reset and the server then said
                «الشركة عندها قيود مرحّلة». The dialog now says it up front and
                takes the button away, so the screen and the behaviour agree (ت10).
              */}
              {(resetPreview?.willClear.journalEntries ?? 0) > 0 && (
                <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">
                  {t("companies.resetData.blockedByJournal")}
                </p>
              )}
              <p className="text-sm text-slate-600">
                {t("companies.resetData.typeName")}
              </p>
              <p
                dir="ltr"
                className="select-all rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-center font-mono text-sm font-bold text-slate-800"
              >
                {resetTarget.name}
              </p>
              <input
                value={resetConfirm}
                onChange={(e) => {
                  setResetConfirm(e.target.value);
                  setResetError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleReset();
                }}
                placeholder={resetTarget.name}
                aria-label={t("companies.resetData.typeName")}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-100"
              />
              {resetError && (
                <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {resetError}
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={!!resettingId}
                onClick={() => {
                  setResetTarget(null);
                  setResetConfirm("");
                  setResetError("");
                }}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={
                  !!resettingId
                  || resetConfirm.trim() !== resetTarget.name.trim()
                  || (resetPreview?.willClear.journalEntries ?? 0) > 0
                }
                onClick={() => void handleReset()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {resettingId ? (
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                    aria-hidden="true"
                  />
                ) : (
                  <Eraser size={15} />
                )}
                {t("companies.resetData.action")}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:max-w-md">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={`${t("common.search")} ${t("common.company")}...`}
          />
        </div>
        <div className="flex items-center gap-3">
          <TablePrintButton page="companies" title={t("companies.title")} filename="companies" getRows={getExport} />
          <ExportButton filename="companies" getExport={getExport} disabled={filtered.length === 0} />
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
          <p className="text-sm text-gray-500">
            {t("pagination.showing")} {formatNumberAr(filtered.length)} {t("pagination.of")} {formatNumberAr(companies.length)}
          </p>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="flex min-h-[200px] items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm">
          <p className="text-sm text-gray-400">{t("common.noData")}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {filtered.map((company) => {
            const returnsNet = (company.purchaseReturns || 0) - (company.salesReturns || 0);
            return (
              <div
                key={company.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition-all hover:shadow-lg"
              >
                <div className="border-b border-slate-100 p-5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-2xl">
                        {COMPANY_ICONS[company.name] || "🏢"}
                      </span>
                      <div>
                        <h2 className="font-bold text-lg leading-tight text-slate-900">
                          {company.name}
                          {company.archivedAt && (
                            <span className="mr-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 align-middle">
                              {t("ui.archived")}
                            </span>
                          )}
                        </h2>
                        {company.nameAr && <p className="text-sm text-gray-400">{company.nameAr}</p>}
                      </div>
                    </div>
                    <div className="flex flex-none items-center gap-1">
                      <RowAction label={t("common.edit")} icon={<Pencil size={18} />} onClick={() => openEdit(company)} tone="primary" />
                      <RowAction
                        label={company.archivedAt ? t("ui.unarchive") : t("ui.archive_2")}
                        icon={<Archive size={18} />}
                        onClick={() => handleArchive(company.id, !company.archivedAt)}
                        tone={company.archivedAt ? "neutral" : "warning"}
                      />
                      <RowAction label={t("common.delete")} icon={<Trash2 size={18} />} onClick={() => handleDelete(company.id)} tone="danger" />
                    </div>
                  </div>
                </div>

                <div className="p-5">
                  <p className="mb-3 text-xs font-semibold tracking-wide text-gray-400 uppercase">
                    {t("companies.netProfit")}
                  </p>
                  <div className="space-y-2 border-b border-slate-100 pb-3">
                    <div className="flex flex-col gap-0.5 text-sm">
                      <span className="min-w-0 leading-tight text-gray-500">{t("companies.totalRevenue")}</span>
                      <span className="whitespace-nowrap text-base font-bold tabular-nums text-green-600">{formatSignedMoneyAr(company.totalSales)}</span>
                    </div>
                    <div className="flex flex-col gap-0.5 text-sm">
                      <span className="min-w-0 leading-tight text-gray-500">{t("ui.costOfGoodsSold")}</span>
                      <span className="whitespace-nowrap text-base font-bold tabular-nums text-red-600">{formatSignedMoneyAr(-(company.costOfGoodsSold ?? 0))}</span>
                    </div>
                    <div className="flex flex-col gap-0.5 text-sm">
                      <span className="min-w-0 leading-tight text-gray-500">{t("ui.operatingExpenses")}</span>
                      <span className="whitespace-nowrap text-base font-bold tabular-nums text-red-600">{formatSignedMoneyAr(-(company.totalExpenses || 0))}</span>
                    </div>
                    {returnsNet !== 0 && (
                      <div className="flex items-center justify-between text-sm">
                        <span className="min-w-0 pe-2 leading-tight text-gray-500">{t("companies.netReturns")}</span>
                        <span className={`whitespace-nowrap text-base font-bold tabular-nums ${returnsNet >= 0 ? "text-green-600" : "text-red-600"}`}>
                          {formatSignedMoneyAr(returnsNet)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="min-w-0 text-sm font-medium leading-tight text-gray-600">
                      {t("companies.netProfit")}
                    </span>
                    <span className={`shrink-0 whitespace-nowrap text-xl font-bold tabular-nums ${company.netProfit >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                      {t("ui.p1Egp_2", { p1: formatNumberAr(company.netProfit) })}
                    </span>
                  </div>
                </div>

                <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3">
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div>
                      <p className="font-bold text-base text-slate-800">{company.counts.salesOrders}</p>
                      <p className="text-gray-500">{t("navigation.sales")}</p>
                    </div>
                    <div>
                      <p className="font-bold text-base text-slate-800">{company.counts.purchaseOrders}</p>
                      <p className="text-gray-500">{t("navigation.purchases")}</p>
                    </div>
                    <div>
                      <p className="font-bold text-base text-slate-800">{company.totalSettlements}</p>
                      <p className="text-gray-500">{t("companies.settlements")}</p>
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-100 p-3 space-y-2">
                  <button
                    onClick={() => router.push(`/companies/${company.id}/report`)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
                  >
                    <FileText size={16} />
                    {t("reports.financialReport")}
                  </button>
                  {isGeneralManager && (
                  <>
                  <button
                    onClick={() => setResetTarget(company)}
                    disabled={!resetEnabled || resettingId === company.id}
                    title={resetEnabled ? undefined : t("companies.resetData.disabledHint")}
                    aria-disabled={!resetEnabled}
                    className={`flex w-full items-center justify-center gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-700 transition ${
                      resetEnabled ? "hover:bg-amber-100" : "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400"
                    } ${resettingId === company.id ? "cursor-wait opacity-60" : ""}`}
                  >
                    {resettingId === company.id ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
                    ) : (
                      <Eraser size={16} className="shrink-0" />
                    )}
                    {t("companies.resetData.action")}
                  </button>
                  {!resetEnabled && (
                    <p className="text-center text-xs text-slate-500">{t("companies.resetData.disabledHint")}</p>
                  )}
                  </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
