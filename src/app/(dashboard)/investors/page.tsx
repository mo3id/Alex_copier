"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/context";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import PrinterLoader from "@/components/PrinterLoader";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import {
  Plus,
  Save,
  Trash2,
  X,
  Users,
  UserCheck,
  Wallet,
  TrendingUp,
  Eye,
  Pencil,
  FileText,
  Receipt,
} from "lucide-react";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useConfirm, useToast } from "@/components/UIProvider";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { usePermissions } from "@/components/PermissionsProvider";
import RecordInvestorPaymentModal, {
  type InvestorForPayment,
  type InvestorPaymentEditTarget,
  type InvestorTreasuryOption,
} from "@/components/RecordInvestorPaymentModal";
import InvestorStatementModal from "@/components/InvestorStatementModal";
import ImportDialog from "@/components/ImportDialog";
import {
  buildInvestorStatement,
  type InvestorDistributionLite,
  type InvestorStatement,
  type InvestorStatementEntry,
  type InvestorTreasuryTxLite,
} from "@/lib/investor-statement";
import { formatNumberAr } from "@/lib/format-number";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Company {
  id: string;
  name: string;
  nameAr?: string | null;
  isActive?: boolean;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  taxNumber?: string | null;
  tradeRegister?: string | null;
}

interface InvestorDistributionItem extends InvestorDistributionLite {
  id: string;
  amount: number;
  isPaid?: boolean;
  paidAt: string | null;
  createdAt: string;
  cycle?: {
    id: string;
    cycleDate?: string | null;
    notes?: string | null;
  } | null;
}

interface InvestorTreasuryTx extends InvestorTreasuryTxLite {
  id: string;
  voucherNumber: string;
  voucherType: "RECEIPT" | "PAYMENT" | "TRANSFER";
  direction: "IN" | "OUT";
  amount: number;
  transactionDate: string;
  description: string;
  reversedTransactionId?: string | null;
  treasuryId?: string | null;
  treasury?: { id: string; name: string; type?: string } | null;
}

interface Investor {
  id: string;
  name: string;
  phone: string | null;
  companyId?: string | null;
  company?: { id: string; name: string; nameAr?: string | null } | null;
  investedAmount: number;
  monthlyProfit: number;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
  distributions?: InvestorDistributionItem[];
  treasuryTransactions?: InvestorTreasuryTx[];
  totalProfits?: number;
  totalPaid?: number;
  profitBalance?: number;
  statement?: InvestorStatement;
}

const emptyForm = {
  name: "",
  phone: "",
  companyId: "",
  investedAmount: "",
  monthlyProfit: "",
  isActive: true,
  postCapitalReceipt: true,
  treasuryId: "",
};

const ALL_TAB = "";
const NO_COMPANY_TAB = "__no_company__";

export default function InvestorsPage() {
  const { t, dir } = useI18n();
  const { canAct } = usePermissions();
  const canAdd = canAct("investors", "add");
  const canImport = canAct("investors", "import");
  const [showImport, setShowImport] = useState(false);
  const canEdit = canAct("investors", "edit");
  const canDelete = canAct("investors", "delete");

  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [investors, setInvestors] = useState<Investor[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [treasuries, setTreasuries] = useState<InvestorTreasuryOption[]>([]);
  const [search, setSearch] = useState("");
  const [companyTab, setCompanyTab] = useState<string>(ALL_TAB);
  const [showForm, setShowForm] = useState(false);
  const [editingInvestor, setEditingInvestor] = useState<Investor | null>(null);
  const [viewingInvestor, setViewingInvestor] = useState<Investor | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  const [statementInvestorId, setStatementInvestorId] = useState<string | null>(null);
  const [statementDetail, setStatementDetail] = useState<InvestorStatement | null>(null);
  const statementInvestorIdRef = useRef<string | null>(null);
  const viewingInvestorIdRef = useRef<string | null>(null);
  useEffect(() => {
    statementInvestorIdRef.current = statementInvestorId;
    viewingInvestorIdRef.current = viewingInvestor?.id ?? null;
  }, [statementInvestorId, viewingInvestor]);
  const [paymentInvestor, setPaymentInvestor] = useState<InvestorForPayment | null>(null);
  const [editingPayment, setEditingPayment] = useState<InvestorPaymentEditTarget | null>(null);
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** The server's refusal, kept in the dialog so it cannot fade away unseen. */
  const [formError, setFormError] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  // Every load takes a ticket, and only the newest one is allowed to write the
  // state. Two loads run after a write — the one the page starts itself and the
  // one the change notification starts — and the older answer could land last
  // and put the row back to its previous figures until a reload.
  const fetchSeqRef = useRef(0);

  // The investor list carries its filters to the server, so the count above the
  // table describes every match rather than the rows already downloaded.
  const investorsQuery = useMemo(() => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (companyTab && companyTab !== NO_COMPANY_TAB) params.set("companyId", companyTab);
    return params.toString();
  }, [search, companyTab]);

  const fetchAll = async () => {
    const ticket = ++fetchSeqRef.current;
    try {
      const [invRes, compRes, trRes] = await Promise.all([
        fetch(`/api/investors?${investorsQuery}`, { cache: "no-store" }),
        fetch("/api/companies"),
        fetch("/api/treasury?includeShared=true", { cache: "no-store" }),
      ]);
      const [invData, compData, trData] = await Promise.all([
        invRes.json(),
        compRes.json(),
        trRes.ok ? trRes.json().catch(() => []) : Promise.resolve([]),
      ]);
      if (ticket !== fetchSeqRef.current) return;
      const invList: Investor[] = Array.isArray(invData) ? invData : [];
      setInvestors(invList);
      setCompanies(Array.isArray(compData) ? compData : []);
      setTreasuries(Array.isArray(trData) ? trData : []);

      const openStmtId = statementInvestorIdRef.current;
      if (openStmtId) {
        const res = await fetch(`/api/investors/${openStmtId}`, { cache: "no-store" });
        if (res.ok) {
          const detail = await res.json();
          if (detail?.statement) {
            setStatementDetail(detail.statement);
          } else if (detail) {
            setStatementDetail(buildFallbackStatement(detail));
          }
        }
      }
      const openViewId = viewingInvestorIdRef.current;
      if (openViewId && openViewId !== openStmtId) {
        const matched = invList.find((x) => x.id === openViewId);
        if (matched) setViewingInvestor(matched);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [investorsQuery]);
  const { refresh, refreshing } = useAutoRefresh(fetchAll, ["investors", "treasury"]);

  const openAddForm = () => {
    setEditingInvestor(null);
    setForm({
      ...emptyForm,
      companyId: companyTab && companyTab !== NO_COMPANY_TAB ? companyTab : "",
    });
    setShowForm(true);
  };

  useAutoAddForm(openAddForm);

  const openEditForm = (investor: Investor) => {
    setViewingInvestor(null);
    setEditingInvestor(investor);
    setForm({
      name: investor.name,
      phone: investor.phone || "",
      companyId: investor.companyId || "",
      investedAmount: String(investor.investedAmount ?? 0),
      monthlyProfit: String(investor.monthlyProfit ?? 0),
      isActive: investor.isActive,
      postCapitalReceipt: true,
      treasuryId: "",
    });
    setShowForm(true);
  };

  const openViewModal = async (investor: Investor) => {
    setViewingInvestor(investor);
    setViewLoading(true);
    try {
      const res = await fetch(`/api/investors/${investor.id}`, { cache: "no-store" });
      if (res.ok) {
        const detail = await res.json();
        setViewingInvestor(detail);
      }
    } finally {
      setViewLoading(false);
    }
  };

  const buildFallbackStatement = (inv: Investor): InvestorStatement =>
    inv.statement ||
    buildInvestorStatement(
      {
        ...inv,
        companyName: companyName(inv.companyId) || inv.company?.nameAr || inv.company?.name || null,
      },
      inv.distributions || [],
      inv.treasuryTransactions || [],
    );

  const openStatementModal = async (investor: Investor) => {
    // Build the statement before opening anything: if it throws, the click used
    // to die silently and the page looked like it ignored the button.
    let fallback: InvestorStatement;
    try {
      fallback = buildFallbackStatement(investor);
    } catch {
      toastError(t("ui.couldNotPrepareTheStatement"));
      return;
    }
    setStatementInvestorId(investor.id);
    setStatementDetail(fallback);
    try {
      const res = await fetch(`/api/investors/${investor.id}`, { cache: "no-store" });
      if (res.ok) {
        const detail = await res.json();
        if (detail?.statement) {
          setStatementDetail(detail.statement);
        } else if (detail) {
          setStatementDetail(buildFallbackStatement(detail));
        }
      }
    } catch {
      // Keep fallback statement already displayed
    }
  };

  const refreshStatementIfOpen = async (investorId: string) => {
    if (statementInvestorId !== investorId) return;
    try {
      const res = await fetch(`/api/investors/${investorId}`, { cache: "no-store" });
      if (res.ok) {
        const detail = await res.json();
        if (detail?.statement) setStatementDetail(detail.statement);
      }
    } catch {
      // Ignore transient refresh failure
    }
  };

  const openPaymentModal = (investor: Investor) => {
    const st = buildFallbackStatement(investor);
    setEditingPayment(null);
    setPaymentInvestor({
      id: investor.id,
      name: investor.name,
      companyId: investor.companyId,
      company: investor.company,
      investedAmount: investor.investedAmount,
      monthlyProfit: investor.monthlyProfit,
      totalProfits: investor.totalProfits ?? st.totalProfits,
      totalPaid: investor.totalPaid ?? st.totalPaid,
      profitBalance: investor.profitBalance ?? st.balance,
    });
    setShowPaymentModal(true);
  };

  const handleEditPaymentFromStatement = (entry: InvestorStatementEntry) => {
    if (!statementInvestorId) return;
    const inv = investors.find((x) => x.id === statementInvestorId);
    if (!inv) return;
    const st = statementDetail || buildFallbackStatement(inv);
    setPaymentInvestor({
      id: inv.id,
      name: inv.name,
      companyId: inv.companyId,
      company: inv.company,
      investedAmount: inv.investedAmount,
      monthlyProfit: inv.monthlyProfit,
      totalProfits: st.totalProfits,
      totalPaid: st.totalPaid,
      profitBalance: st.balance,
    });
    setEditingPayment({
      id: entry.id,
      amount: entry.debit,
      date: entry.date,
      label: entry.label,
      docNumber: entry.docNumber,
      treasuryId: entry.treasuryId,
    });
    setShowPaymentModal(true);
  };

  const handleDeletePaymentFromStatement = async (entry: InvestorStatementEntry) => {
    if (!statementInvestorId) return;
    const confirmed = await confirmAction({
      title: t("ui.deleteAndReverseTheInvestor"),
      message: t("ui.areYouSureYouWant_12", { p1: entry.docNumber || "", p2: formatNumberAr(entry.debit) }),
      confirmLabel: t("common.delete"),
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/investors/${statementInvestorId}/payments/${entry.id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toastError(data?.error || t("common.error"));
        return;
      }
      toastSuccess(t("ui.thePaymentWasDeletedAnd"));
      notifyDataChanged(["investors", "treasury"]);
      await fetchAll();
      await refreshStatementIfOpen(statementInvestorId);
    } catch {
      toastError(t("common.error"));
    }
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingInvestor(null);
    setForm(emptyForm);
  };

  const activeCompanies = companies.filter((c) => c.isActive !== false);
  const companyName = (id: string | null | undefined): string => {
    if (!id) return "";
    const c = companies.find((x) => x.id === id);
    return c ? c.nameAr || c.name : id;
  };

  // The server applied the search and the company tab; these are its rows.
  const baseFiltered = investors;

  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const i of baseFiltered) {
      const id = i.companyId ?? null;
      if (!id) counts[NO_COMPANY_TAB] = (counts[NO_COMPANY_TAB] ?? 0) + 1;
      else counts[id] = (counts[id] ?? 0) + 1;
    }
    return counts;
  }, [baseFiltered]);

  const filtered = baseFiltered;

  const hasActiveFilters = search !== "" || companyTab !== "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // The cards count the rows under them: filtered, not every investor loaded.
  const stats = useMemo(() => {
    const totalInvested = filtered.reduce((sum, i) => sum + (i.investedAmount || 0), 0);
    const totalMonthlyProfit = filtered.reduce((sum, i) => sum + (i.monthlyProfit || 0), 0);
    const totalProfitDue = filtered.reduce((sum, i) => sum + (i.profitBalance ?? 0), 0);
    return {
      total: filtered.length,
      active: filtered.filter((i) => i.isActive).length,
      totalInvested,
      totalMonthlyProfit,
      totalProfitDue,
    };
  }, [filtered]);

  const resetFilters = () => {
    setSearch("");
    setCompanyTab(ALL_TAB);
    setPage(1);
  };
  const selectCompanyTab = (tab: string) => {
    setCompanyTab(tab);
    setPage(1);
  };

  const exportInvestors = () => ({
    headers: [
      t("investors.name"),
      t("customers.phone"),
      t("investors.company"),
      t("investors.investedAmount"),
      t("investors.monthlyProfit"),
      t("ui.totalProfits"),
      t("ui.totalPaid"),
      t("ui.remainingDue"),
    ],
    rows: filtered.map((i) => [
      i.name,
      i.phone || "",
      companyName(i.companyId) || i.company?.nameAr || i.company?.name || "",
      i.investedAmount == null ? "" : String(i.investedAmount),
      i.monthlyProfit == null ? "" : String(i.monthlyProfit),
      i.totalProfits == null ? "" : String(i.totalProfits),
      i.totalPaid == null ? "" : String(i.totalPaid),
      i.profitBalance == null ? "" : String(i.profitBalance),
    ]),
  });

  // A capital figure below the recorded one is a refund, and the server refuses
  // it. Shown here so the dialog answers before the request goes out.
  const capitalReduction =
    Boolean(editingInvestor) &&
    form.investedAmount.trim() !== "" &&
    Number.isFinite(Number(form.investedAmount)) &&
    Number(form.investedAmount) < Number(editingInvestor?.investedAmount ?? 0);

  const handleSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    // 0% is allowed and must save. The warning lives in the form itself, under
    // the field, so the accountant reads it before pressing save; a confirm here
    // silently blocked the save when its provider was not on the page.
    if (capitalReduction) {
      const message =
        t("ui.theCapitalCannotBeReduced");
      toastError(message);
      return;
    }
    setFormError("");
    setSaving(true);
    try {
      const payload = {
        name: form.name,
        phone: form.phone || null,
        companyId: form.companyId,
        investedAmount: form.investedAmount ? parseFloat(form.investedAmount) : 0,
        monthlyProfit: form.monthlyProfit.trim() !== "" ? parseFloat(form.monthlyProfit) : 0,
        ...(editingInvestor ? { isActive: form.isActive } : {}),
        postCapitalReceipt: form.postCapitalReceipt,
        ...(form.postCapitalReceipt && !editingInvestor && form.treasuryId ? { treasuryId: form.treasuryId } : {}),
      };

      const url = editingInvestor ? `/api/investors/${editingInvestor.id}` : "/api/investors";
      const method = editingInvestor ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // The dialog says it too: a toast can disappear before it is read, and
        // the message here is a money rule, not a glitch.
        const message = data.error || t("common.error");
        setFormError(message);
        toastError(message);
        return;
      }

      toastSuccess(t("common.savedSuccessfully"));
      if (Array.isArray(data?.warnings)) for (const w of data.warnings) if (w?.message) toastError(w.message);
      closeForm();
      // Refetch immediately: refresh() waits for the next poll tick, which made
      // a newly saved investor take seconds to appear in the list.
      await fetchAll();
      refresh();
      notifyDataChanged(["investors"]);
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  // A guarded delete: say what goes and what is undone, take a reason, and let
  // the server reverse the money before the record disappears.
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; postedCount: number; postedTotal: number } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openDelete = async (id: string) => {
    const investor = investors.find((item) => item.id === id);
    let postedCount = 0;
    let postedTotal = 0;
    // Open first, count second: the dialog used to wait for this request, so a
    // slow or hanging call left the button looking dead.
    setDeleteError(null);
    setDeleteTarget({ id, name: investor?.name || id, postedCount: 0, postedTotal: 0 });
    try {
      const res = await fetch(`/api/investors/${id}`, { cache: "no-store" });
      const detail = await res.json().catch(() => null);
      const posted = (detail?.treasuryTransactions || []) as { amount?: number; reversedTransactionId?: string | null }[];
      const live = posted.filter((row) => !row.reversedTransactionId);
      postedCount = live.length;
      postedTotal = live.reduce((sum, row) => sum + Number(row.amount || 0), 0);
    } catch {
      // best effort: the server still guards the delete
    }
    setDeleteTarget((current) =>
      current && current.id === id ? { ...current, postedCount, postedTotal } : current,
    );
  };

  const handleDelete = async (reason: string) => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/investors/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDeleteError(data.error || t("common.error"));
        return;
      }
      if (viewingInvestor?.id === deleteTarget.id) setViewingInvestor(null);
      setDeleteTarget(null);
      refresh();
      notifyDataChanged(["investors"]);
      toastSuccess(t("common.deletedSuccessfully"));
    } catch {
      toastError(t("common.error"));
    } finally {
      // Without this the dialog kept its «جارٍ الحذف…» state after a refused
      // delete: the server's Arabic reason (an investor with distributions
      // cannot go) was set on the dialog but the button stayed busy forever, so
      // the screen looked hung and the message was never read.
      setDeleteBusy(false);
    }
  };

  const setField = (field: string, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const money = (n: number) => formatNumberAr((n || 0));
  const inp =
    "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className="space-y-5">
        <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.investors.surface} ${SECTION_THEME.investors.border} sm:flex-row sm:items-center sm:justify-between`}>
          <div>
            <div className="flex items-center gap-3">
              <SectionIcon section="investors" size="sm" />
            <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("investors.title")}</h1>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canImport && (
              <button
                onClick={() => setShowImport(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-sky-600 px-4 py-2.5 text-sm font-semibold text-sky-700 transition hover:bg-sky-50"
              >
                {t("common.import")}
              </button>
            )}
            {canAdd && (
              <button
                onClick={openAddForm}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"
              >
                <Plus size={16} />
                {t("investors.addInvestor")}
              </button>
            )}
          </div>
        </div>

        <StatsCards
        section="investors"
          columns={3}
          stats={[
            { label: t("investors.stats.total"), value: formatNumberAr(stats.total), icon: <Users size={18} />, tone: "sky" },
            { label: t("investors.stats.active"), value: formatNumberAr(stats.active), icon: <UserCheck size={18} />, tone: "green" },
            { label: t("investors.totalInvested"), value: t("ui.p1Egp", { p1: money(stats.totalInvested) }), icon: <Wallet size={18} />, tone: "amber" },
            { label: t("investors.totalMonthlyProfit"), value: t("ui.p1Egp", { p1: money(stats.totalMonthlyProfit) }), icon: <TrendingUp size={18} />, tone: "green" },
            { label: t("ui.netProfitsDueToThe"), value: t("ui.p1Egp", { p1: money(stats.totalProfitDue) }), icon: <Receipt size={18} />, tone: "amber" },
          ]}
        />

        {/* Add / Edit Modal */}
        <FormModal
          open={showForm}
          onClose={closeForm}
          title={editingInvestor ? `${t("common.edit")} — ${editingInvestor.name}` : t("investors.addInvestor")}
        >
          <form noValidate onSubmit={handleSubmit} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="name" className="block text-sm font-medium text-slate-700">{t("investors.name")}</label>
              <input id="name"
                type="text"
                placeholder={t("investors.name")}
                value={form.name}
                onChange={(e) => setField("name", e.target.value)}
                className={inp}
                required
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="phone" className="block text-sm font-medium text-slate-700">{t("customers.phone")}</label>
              <input id="phone"
                type="text"
                placeholder={t("customers.phone")}
                value={form.phone}
                onChange={(e) => setField("phone", e.target.value)}
                className={inp}
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label htmlFor="company" className="block text-sm font-medium text-slate-700">{t("investors.company")} *</label>
              <select id="company" value={form.companyId} onChange={(e) => setField("companyId", e.target.value)} className={inp} required>
                <option value="">{t("investors.selectCompany")}</option>
                {activeCompanies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameAr || c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="investedAmount" className="block text-sm font-medium text-slate-700">{t("investors.investedAmount")}</label>
              <input id="investedAmount"
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                value={form.investedAmount}
                onChange={(e) => setField("investedAmount", e.target.value)}
                className={inp}
                required
                aria-invalid={capitalReduction}
                aria-describedby={capitalReduction ? "capital-reduction-hint" : undefined}
              />
              {/* Capital can go up, never down: lowering it is a refund, and a
                  refund is a voucher. The server refuses it, and the screen says
                  so before the request instead of answering with a success. */}
              {capitalReduction && (
                <p id="capital-reduction-hint" className="text-xs font-medium text-rose-600">
                  {t("ui.recordedCapitalP1EgpReducing", { p1: money(editingInvestor?.investedAmount ?? 0) })}
                </p>
              )}
              <label className="flex items-start gap-2 pt-1 text-xs leading-5 text-slate-600">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={form.postCapitalReceipt}
                  onChange={(e) => setField("postCapitalReceipt", e.target.checked)}
                />
                <span>{t("ui.recordAReceiptVoucherFor")}</span>
              </label>
              {/* Capital is real cash: the treasury it lands in is chosen here,
                  never a silent default. The server refuses the save without it. */}
              {form.postCapitalReceipt && !editingInvestor && (
                <div className="space-y-1.5 pt-1">
                  <label htmlFor="capitalTreasury" className="block text-sm font-medium text-slate-700">{t("investors.capitalTreasury")}</label>
                  <select id="capitalTreasury"
                    className={inp}
                    value={form.treasuryId}
                    onChange={(e) => setField("treasuryId", e.target.value)}
                    required
                  >
                    <option value="">—</option>
                    {treasuries
                      .filter((tr) => !form.companyId || tr.companyId === form.companyId)
                      .map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {tr.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-sm font-medium text-slate-700">
                {t("investors.monthlyProfit")} <span className="text-xs text-slate-400">({t("common.optional")})</span>
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="0.00"
                value={form.monthlyProfit}
                onChange={(e) => setField("monthlyProfit", e.target.value)}
                className={inp}
              />
            </div>
            {editingInvestor && (
              <div className="md:col-span-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setField("isActive", e.target.checked)}
                    className="h-4 w-4 rounded border-gray-300 text-sky-600"
                  />
                  {t("common.active")}
                </label>
              </div>
            )}
            {formError && (
              <div
                role="alert"
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100"
              >
                {formError}
              </div>
            )}
            <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end md:col-span-2">
              <button
                type="button"
                onClick={closeForm}
                className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
              >
                <X size={16} className="ms-1 inline-block" />
                {t("common.cancel")}
              </button>
              <SubmitButton
                loading={saving}
                label={t("common.save")}
                loadingLabel={t("common.saving")}
                className="bg-blue-600 text-white hover:bg-blue-700"
              >
                <Save size={16} />
              </SubmitButton>
            </div>
          </form>
        </FormModal>

        {/* View Details Modal */}
        <FormModal
          open={Boolean(viewingInvestor)}
          onClose={() => setViewingInvestor(null)}
          title={viewingInvestor ? `${t("common.view")} — ${viewingInvestor.name}` : ""}
        >

      {viewingInvestor && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div>
                  <span className="text-xs text-slate-500">{t("investors.name")}</span>
                  <div className="font-semibold text-slate-900">{viewingInvestor.name}</div>
                </div>
                <div>
                  <span className="text-xs text-slate-500">{t("customers.phone")}</span>
                  <div className="font-medium text-slate-800">{viewingInvestor.phone || "—"}</div>
                </div>
                <div>
                  <span className="text-xs text-slate-500">{t("investors.company")}</span>
                  <div className="font-medium text-slate-800">
                    {companyName(viewingInvestor.companyId) ||
                      viewingInvestor.company?.nameAr ||
                      viewingInvestor.company?.name ||
                      "—"}
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-500">{t("common.status")}</span>
                  <div>
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        viewingInvestor.isActive ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {viewingInvestor.isActive ? t("common.active") : t("common.inactive")}
                    </span>
                  </div>
                </div>
                <div>
                  <span className="text-xs text-slate-500">{t("investors.investedAmount")}</span>
                  <div className="font-bold text-slate-900">{t("ui.p1Egp_2", { p1: money(viewingInvestor.investedAmount) })}</div>
                </div>
                <div>
                  <span className="text-xs text-slate-500">{t("investors.monthlyProfit")}</span>
                  <div className="font-bold text-emerald-700">{t("ui.p1Egp_2", { p1: money(viewingInvestor.monthlyProfit) })}</div>
                </div>
                <div>
                  <span className="text-xs text-slate-500">{t("common.date")}</span>
                  <div className="text-slate-700">
                    {new Date(viewingInvestor.createdAt).toLocaleDateString("ar-EG-u-nu-latn")}
                  </div>
                </div>
              </div>

              {viewLoading ? (
                <div className="py-4 text-center text-xs text-slate-500">{t("common.loading")}</div>
              ) : viewingInvestor.distributions && viewingInvestor.distributions.length > 0 ? (
                <div className="rounded-xl border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                    {t("ui.profitDistributionsP1", { p1: formatNumberAr(viewingInvestor.distributions.length) })}
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                    {viewingInvestor.distributions.map((d) => (
                      <div key={d.id} className="flex items-center justify-between px-3 py-2 text-xs">
                        <span>
                          {new Date(d.cycle?.cycleDate || d.createdAt).toLocaleDateString("ar-EG-u-nu-latn")}
                          {d.cycle?.notes ? ` — ${d.cycle.notes}` : ""}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{t("ui.p1Egp_2", { p1: money(d.amount) })}</span>
                          {canDelete && (
                            <button
                              type="button"
                              title={t("ui.deleteTheDistribution")}
                              aria-label={t("ui.deleteTheDistribution")}
                              onClick={async () => {
                                if (!viewingInvestor) return;
                                const ok = await confirmAction({
                                  title: t("ui.deleteTheProfitDistribution"),
                                  message: t("ui.areYouSureYouWant_13", { p1: money(d.amount) }),
                                  confirmLabel: t("common.delete"),
                                });
                                if (!ok) return;
                                const res = await fetch(`/api/investors/${viewingInvestor.id}/profits/${d.id}`, { method: "DELETE" });
                                const data = await res.json().catch(() => null);
                                if (!res.ok) {
                                  toastError(data?.error || t("common.error"));
                                  return;
                                }
                                toastSuccess(t("ui.theDistributionWasDeleted"));
                                notifyDataChanged(["investors"]);
                                await fetchAll();
                                await openViewModal(viewingInvestor);
                                await refreshStatementIfOpen(viewingInvestor.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100"
                            >
                              <Trash2 size={12} />
                              <span>{t("ui.deleteTheDistribution")}</span>
                            </button>
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {!viewLoading && viewingInvestor.treasuryTransactions && viewingInvestor.treasuryTransactions.length > 0 ? (() => {
                const reversedIds = new Set(
                  viewingInvestor.treasuryTransactions
                    .map((t) => t.reversedTransactionId)
                    .filter((id): id is string => Boolean(id)),
                );
                const activeTxs = viewingInvestor.treasuryTransactions.filter(
                  (t) => !t.reversedTransactionId && !reversedIds.has(t.id),
                );
                if (activeTxs.length === 0) return null;
                return (
                  <div className="rounded-xl border border-slate-200">
                    <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                      {t("ui.theInvestorSTreasuryMovements", { p1: formatNumberAr(activeTxs.length) })}
                    </div>
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                      {activeTxs.map((tx) => (
                        <div key={tx.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-slate-800 truncate">{tx.description}</div>
                            <div className="text-[11px] text-slate-500">
                              <span dir="ltr">{tx.voucherNumber}</span> • {new Date(tx.transactionDate).toLocaleDateString("ar-EG-u-nu-latn")}
                              {tx.treasury?.name ? ` • ${tx.treasury.name}` : ""}
                            </div>
                          </div>
                          <span className={`shrink-0 font-bold ${tx.direction === "OUT" ? "text-rose-700" : "text-emerald-700"}`}>
                            {t("ui.p1P2Egp_2", { p1: tx.direction === "OUT" ? t("ui.payment") : t("ui.receipt"), p2: money(tx.amount) })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })() : null}

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingInvestor;
                    setViewingInvestor(null);
                    void openStatementModal(target);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
                >
                  <FileText size={14} />
                  {t("ui.statement_2")}
                </button>
                {canAdd && viewingInvestor.isActive && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingInvestor;
                      setViewingInvestor(null);
                      openPaymentModal(target);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    <Wallet size={14} />
                    {t("ui.payAProfitShare")}
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => openEditForm(viewingInvestor)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                  >
                    <Pencil size={14} />
                    {t("common.edit")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewingInvestor(null)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  {t("common.close")}
                </button>
                {canDelete && viewingInvestor && (
                  // Deleting from the record itself, not only from the row: the
                  // view modal is where someone decides an investor is a mistake.
                  <button
                    type="button"
                    onClick={() => {
                      const id = viewingInvestor.id;
                      setViewingInvestor(null);
                      void openDelete(id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-600 transition hover:bg-red-100"
                  >
                    <Trash2 size={14} />
                    {t("common.delete")}
                  </button>
                )}
              </div>
            </div>
          )}
        </FormModal>

      {/* The delete dialog lives at page level. It used to sit inside the view
          modal, so the row's «حذف» set a target that had nowhere to render: the
          button looked dead. */}
          <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("ui.deleteTheInvestorP1", { p1: deleteTarget?.name || "" })}
        subject={deleteTarget ? t("ui.postedTreasuryMovementsP1Totalling", { p1: formatNumberAr(deleteTarget.postedCount), p2: formatNumberAr(deleteTarget.postedTotal) }) : undefined}
        consequences={[
          t("ui.theInvestorWillBeRemoved"),
          t("ui.everyPostedTreasuryMovementIn"),
          t("ui.theDeletionReasonIsWritten"),
          t("ui.ifThereAreRecordedProfit"),
        ]}
        confirmLabel={t("ui.confirmDeletingTheInvestor")}
        busyLabel={t("ui.deleting")}
        placeholder={t("ui.writeTheReasonForDeleting_3")}
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => {
          if (deleteBusy) return;
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={(reason) => void handleDelete(reason)}
      />


        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          {/* Inner tabs: all investors + one tab per company. */}
          <div
            role="tablist"
            aria-label={t("investors.companyTabsLabel")}
            className="no-print flex flex-wrap items-center gap-1.5 border-b border-slate-200 p-3"
          >
            <button
              type="button"
              role="tab"
              aria-selected={companyTab === ALL_TAB}
              onClick={() => selectCompanyTab(ALL_TAB)}
              className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                companyTab === ALL_TAB ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              {t("investors.allInvestors")} <span className="ms-1 text-xs opacity-80">({formatNumberAr(baseFiltered.length)})</span>
            </button>
            {activeCompanies.map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={companyTab === c.id}
                onClick={() => selectCompanyTab(c.id)}
                className={`rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                  companyTab === c.id ? "bg-sky-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {c.nameAr || c.name} <span className="ms-1 text-xs opacity-80">({formatNumberAr(tabCounts[c.id] ?? 0)})</span>
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:flex-wrap md:items-center">
            <div className="w-full md:w-80 md:flex-none">
              <SearchInput
                value={search}
                onChange={(v) => {
                  setSearch(v);
                  setPage(1);
                }}
                placeholder={t("investors.searchPlaceholder")}
              />
            </div>
            {hasActiveFilters && (
              <button onClick={resetFilters} className="text-sm text-gray-500 underline hover:text-gray-700">
                {t("common.resetFilters")}
              </button>
            )}
            <div className="mt-2 flex flex-wrap gap-2 md:ms-auto md:mt-0">
              <RefreshButton onRefresh={refresh} refreshing={refreshing} />
              <TablePrintButton page="investors" title={t("investors.title")} filename="investors" getRows={exportInvestors} />
              <ExportButton filename="investors" getExport={exportInvestors} disabled={filtered.length === 0} />
            </div>
          </div>

          {loading ? (
            <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
              <PrinterLoader size="md" label={t("common.loading")} />
            </div>
          ) : investors.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <p className="text-sm text-gray-400">{t("common.noData")}</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex min-h-[200px] items-center justify-center">
              <p className="text-sm text-gray-400">{t("common.noData")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1060px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.name")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("customers.phone")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.company")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.investedAmount")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("investors.monthlyProfit")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.totalProfits")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.paid_8")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("ui.remainingDue")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                  </tr>
                )}
                  {paged.map((investor) => {
                    const totalProfits = investor.totalProfits ?? 0;
                    const totalPaid = investor.totalPaid ?? 0;
                    const profitBalance = investor.profitBalance ?? totalProfits - totalPaid;

                    return (
                    <tr key={investor.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm font-medium">
                        <span className={!investor.isActive ? "text-slate-400 line-through" : ""}>{investor.name}</span>
                      </td>
                      <td className="px-4 py-3 text-sm">{investor.phone || "—"}</td>
                      <td className="px-4 py-3 text-sm">
                        {companyName(investor.companyId) || investor.company?.nameAr || investor.company?.name || "—"}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium">{t("ui.p1Egp_2", { p1: money(investor.investedAmount) })}</td>
                      <td className="px-4 py-3 text-sm font-medium text-slate-700">{t("ui.p1Egp_2", { p1: money(investor.monthlyProfit) })}</td>
                      <td className="px-4 py-3 text-sm font-semibold text-blue-700">{t("ui.p1Egp_2", { p1: money(totalProfits) })}</td>
                      <td className="px-4 py-3 text-sm font-semibold text-emerald-700">{t("ui.p1Egp_2", { p1: money(totalPaid) })}</td>
                      <td className="px-4 py-3 text-sm">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            profitBalance > 0
                              ? "bg-amber-100 text-amber-800"
                              : profitBalance < 0
                                ? "bg-sky-100 text-sky-800"
                                : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {profitBalance < 0
                            ? t("ui.downPaymentP1Egp", { p1: money(Math.abs(profitBalance)) })
                            : t("ui.p1Egp", { p1: money(profitBalance) })}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openStatementModal(investor)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                            title={t("ui.viewAndPrintTheInvestor")}
                          >
                            <FileText size={13} />
                            {t("ui.statement")}
                          </button>
                          {canAdd && investor.isActive && (
                            <button
                              type="button"
                              onClick={() => openPaymentModal(investor)}
                              className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-xs font-semibold text-white hover:bg-emerald-700 shadow-2xs"
                              title={t("ui.payAShareOfThe")}
                            >
                              <Wallet size={13} />
                              {t("ui.payAnInstalment")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openViewModal(investor)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                          >
                            <Eye size={13} />
                            {t("common.view")}
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditForm(investor)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 hover:text-sky-800"
                            >
                              <Pencil size={13} />
                              {t("common.edit")}
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void openDelete(investor.id)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-800"
                            >
                              <Trash2 size={13} />
                              {t("common.delete")}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            currentPage={safePage}
            totalPages={totalPages}
            onPageChange={setPage}
            totalItems={filtered.length}
            pageSize={PAGE_SIZE}
          />
        </div>
      </div>

      {/* Investor Account Statement Modal */}
      <InvestorStatementModal
        open={Boolean(statementInvestorId && statementDetail)}
        onClose={() => {
          setStatementInvestorId(null);
          setStatementDetail(null);
        }}
        statement={statementDetail}
        company={companies.find((c) => c.id === (investors.find((x) => x.id === statementInvestorId)?.companyId ?? "")) ?? null}
        canAdd={canAdd}
        canEdit={canEdit}
        canDelete={canDelete}
        onRecordPayment={() => {
          const inv = investors.find((x) => x.id === statementInvestorId);
          if (inv) openPaymentModal(inv);
        }}
        onEditPayment={handleEditPaymentFromStatement}
        onDeletePayment={handleDeletePaymentFromStatement}
        onChanged={async () => {
          await fetchAll();
          if (statementInvestorId) await refreshStatementIfOpen(statementInvestorId);
        }}
      />

      {/* Record / Edit Investor Profit Payment Modal */}
      <RecordInvestorPaymentModal
        key={editingPayment ? `edit-${editingPayment.id}` : `new-${paymentInvestor?.id || "none"}-${showPaymentModal}`}
        open={showPaymentModal}
        onClose={() => {
          setShowPaymentModal(false);
          setEditingPayment(null);
        }}
        investor={paymentInvestor}
        treasuries={treasuries}
        payment={editingPayment}
        canDelete={canDelete}
        onSuccess={async () => {
          await fetchAll();
          if (statementInvestorId) await refreshStatementIfOpen(statementInvestorId);
        }}
      />

      <ImportDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        entity="investors"
        title={`${t("common.import")} — ${t("investors.title")}`}
        onImported={() => { void fetchAll(); }}
      />
    </div>
  );
}
