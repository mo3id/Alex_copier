"use client";

import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";
import { formatEgyptDateISO } from "@/lib/datetime";

import { useEffect, useState, useCallback, useRef } from "react";
import { newClientRequestId } from "@/lib/client-request-id";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useSessionUser } from "@/components/SessionUserProvider";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput, { matchesQuery } from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import CompanyTabs from "@/components/CompanyTabs";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import SelectWithAdd from "@/components/SelectWithAdd";
import SearchableSelect from "@/components/SearchableSelect";
import { CheckCircle2, Plus, Printer, Save, Trash2, Wallet, Clock3, BadgeCheck, Undo2 } from "lucide-react";
import DateRangeFilter, { inDateRange } from "@/components/DateRangeFilter";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { DateTimeCell } from "@/components/DateTimeCell";
import PrinterLoader from "@/components/PrinterLoader";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { useUrlParams, useSearchWithDefault } from "@/hooks/useUrlParams";
import { apiErrorMessage } from "@/lib/api-client";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { formatNumberAr, formatNumberByLocale, signPrefixAr } from "@/lib/format-number";
import { customersForCompany } from "@/lib/customer-company-tabs";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Company { id: string; name: string; }
interface Customer { id: string; name: string; remainingDebt?: number; companyIds?: string[]; }
interface Engineer { id: string; name: string; }
interface User { id: string; name: string; }
interface Settlement {
  id: string; settlementNumber: string; companyId: string; customerId: string | null; engineerId: string | null;
  amount: number; paymentMethod: string; reason: string; status: string; collectedBy: string; direction?: string;
  verifiedBy: string | null; createdAt: string; company: Company; customer: Customer | null;
  engineer: Engineer | null; collector: User; verifier: User | null;
  treasuryTransaction?: { id: string; isDeleted?: boolean } | null;
}

const PAYMENT_METHOD_LABELS = (t: TFn): Record<string, string> => ({ CASH: t("ui.cash_4"), CREDIT: t("ui.credit_2") });
const STATUS_LABELS = (t: TFn): Record<string, string> => ({ INITIAL: t("ui.legacyInitial"), VERIFIED: t("ui.verified") });

const CAN_VERIFY_ROLES = ["GENERAL_MANAGER", "ACCOUNTANT", "COMPANY_MANAGER"];

function formatSettlementRef(ref: string, t: TFn): string {
  if (/^(RET|STL)-c[a-z0-9]{15,}$/i.test(ref)) {
    return t("ui.returnSettlement");
  }
  return ref;
}

function formatSettlementReason(reason: string): string {
  return reason.replace(/\s*—\s*c[a-z0-9]{15,}/gi, "").trim();
}

export default function SettlementsPage() {
  const { t, dir, locale } = useI18n();
  
  const { success: toastSuccess, error: toastError } = useToast();
  const confirmAction = useConfirm();
  const askReason = useReasonConfirm();
  const sessionUser = useSessionUser();
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const canVerify = CAN_VERIFY_ROLES.includes(session?.user?.role ?? "");
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [engineers, setEngineers] = useState<Engineer[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /**
   * The amount the collector entered does not match the figure the system
   * computed for the party. The save stops here until they say what happens to
   * the difference: it stays on the account as credit, or it goes back as cash.
   */
  const [mismatch, setMismatch] = useState<{
    expected: number;
    actual: number;
    difference: number;
    message: string;
    payload: Record<string, unknown>;
  } | null>(null);
  const [showForm, setShowForm] = useState(false);
  // The window that says what this settlement will move, before it moves it.
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactBusy, setImpactBusy] = useState(false);
  const pendingPayload = useRef<Record<string, unknown> | null>(null);
  /** The id this save attempt sends, reused until the settlement is saved. */
  const saveRequestId = useRef<string>("");
  // A settlement moves real cash, so it names the box the money is in.
  const [treasuries, setTreasuries] = useState<{ id: string; name: string; companyId?: string | null; currentBalance?: number }[]>([]);
  const urlParams = useUrlParams(["focus"]);
  const focusedSettlement = urlParams.focus ? settlements.find((s) => s.id === urlParams.focus) : undefined;
  const [search, setSearchInput] = useSearchWithDefault(focusedSettlement?.settlementNumber ?? "");
  // The row had no way to open the settlement itself; this is that view.
  const [viewSettlement, setViewSettlement] = useState<Settlement | null>(null);
  const [viewLoading, setViewLoading] = useState(false);
  // إلغاء التحقق: تسوية اتعملت غلط كانت بتقعد متحققة للأبد.
  const [unverifyTarget, setUnverifyTarget] = useState<Settlement | null>(null);
  const [unverifyReason, setUnverifyReason] = useState("");
  // Correcting a settlement that is still «أولي»: an amount typed wrong is the
  // commonest mistake in this screen, and there was no way to fix it — only to
  // delete the whole record.
  const [editTarget, setEditTarget] = useState<Settlement | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editReason, setEditReason] = useState("");
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState("");
  const [unverifyBusy, setUnverifyBusy] = useState(false);
  // The button stays locked until the reason says something, and it says so.
  const unverifyTooShort = unverifyReason.trim().length < 3;
  const [deleteTarget, setDeleteTarget] = useState<Settlement | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [form, setForm] = useState({ companyId: "", customerId: "", engineerId: "", amount: "", paymentMethod: "CASH", reason: "", direction: "ADDITION", treasuryId: "" });
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  // The settlement list carries its filters to the server; the pickers are
  // loaded once, because they do not depend on the filter.
  const loadSettlements = useCallback(async () => {
    const query = new URLSearchParams();
    if (statusFilter) query.set("status", statusFilter);
    if (companyFilter) query.set("companyId", companyFilter);
    if (dateFrom) query.set("from", dateFrom);
    if (dateTo) query.set("to", dateTo);
    if (search.trim()) query.set("q", search.trim());
    const res = await fetch(`/api/settlements?${query.toString()}`, { cache: "no-store" });
    const data = await res.json().catch(() => []);
    setSettlements(Array.isArray(data) ? data : []);
  }, [statusFilter, companyFilter, dateFrom, dateTo, search]);

  const fetchData = async () => {
    try {
      const [sRes, coRes, cuRes, eRes, trRes] = await Promise.all([fetch("/api/settlements", { cache: "no-store" }), fetch("/api/companies"), fetch("/api/customers?fields=id,name"), fetch("/api/engineers/options"), fetch("/api/treasury", { cache: "no-store" })]);
      const sData = await sRes.json().catch(() => []);
      const cData = await coRes.json().catch(() => []);
      const cuData = await cuRes.json().catch(() => []);
      const eData = await eRes.json().catch(() => []);
      setSettlements(Array.isArray(sData) ? sData : []);
      setCompanies(Array.isArray(cData) ? cData : []);
      setCustomers(Array.isArray(cuData) ? cuData : []);
      setEngineers(Array.isArray(eData) ? eData : []);
      const trData = await trRes.json().catch(() => []);
      setTreasuries(Array.isArray(trData) ? trData : []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchData(); }, []);
  useEffect(() => {
    const timer = setTimeout(() => void loadSettlements(), 0);
    return () => clearTimeout(timer);
  }, [loadSettlements]);
  const { refresh, refreshing } = useAutoRefresh(fetchData, ["settlements", "customers", "engineers", "sales"]);

  useAutoAddForm(() => { void refresh(); setShowForm(true); });

  const buildPayload = () => ({
    ...form,
    amount: parseFloat(form.amount) || 0,
    customerId: form.customerId || undefined,
    engineerId: form.engineerId || undefined,
    collectedBy: "",
    // One id per save attempt: a double click records one settlement, not two.
    clientRequestId: saveRequestId.current || (saveRequestId.current = newClientRequestId("set")),
  });

  // Nothing is saved before the window has shown what it will move: the preview
  // runs the same settlement and rolls it back.
  const openImpact = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (impactBusy) return;
    const payload = buildPayload();
    pendingPayload.current = payload;
    setImpactPreview(null);
    setImpactError(null);
    setImpactLoading(true);
    try {
      const res = await fetch("/api/settlements/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setImpactError(apiErrorMessage(data, t));
        return;
      }
      setImpactPreview(data as ImpactPreview);
    } catch {
      setImpactError(t("common.error"));
    } finally {
      setImpactLoading(false);
    }
  };

  const handleCreate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSaving(true);
    setImpactBusy(true);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pendingPayload.current ?? buildPayload()),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === "SETTLEMENT_AMOUNT_MISMATCH") {
        // One dialog on screen at a time: the preview card is still open behind
        // this answer, and at the same z-index it painted over the card, so the
        // two buttons existed but nothing could be clicked. Close it first.
        setImpactPreview(null);
        setImpactError(null);
        setImpactLoading(false);
        setImpactBusy(false);
        // Never a bare refusal: the three numbers and the two choices.
        setMismatch({
          expected: Number(data.expected ?? 0),
          actual: Number(data.actual ?? 0),
          difference: Number(data.difference ?? 0),
          message: String(data.error ?? ""),
          payload: pendingPayload.current ?? buildPayload(),
        });
        return;
      }
      if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
      setForm({ companyId: "", customerId: "", engineerId: "", amount: "", paymentMethod: "CASH", reason: "", direction: "ADDITION", treasuryId: "" });
      setShowForm(false);
      saveRequestId.current = "";
      pendingPayload.current = null;
      setImpactPreview(null);
      setImpactError(null);
      await refresh({ force: true });
      notifyDataChanged(["settlements", "customers", "sales", "engineers"]);
      const savedNumber = data?.settlementNumber || "";
      toastSuccess(
        savedNumber
          ? t("ui.settlementP1WasSavedIt", { p1: formatSettlementRef(savedNumber, t) })
          : t("common.savedSuccessfully"),
      );
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
      setImpactBusy(false);
    }
  };

  const resolveMismatch = async (resolution: "CREDIT_BALANCE" | "CASH_REFUND") => {
    if (!mismatch) return;
    const payload = mismatch.payload;
    setMismatch(null);
    setSaving(true);
    setImpactBusy(true);
    try {
      const res = await fetch("/api/settlements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, differenceResolution: resolution }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      setForm({ companyId: "", customerId: "", engineerId: "", amount: "", paymentMethod: "CASH", reason: "", direction: "ADDITION", treasuryId: "" });
      setShowForm(false);
      saveRequestId.current = "";
      pendingPayload.current = null;
      setImpactPreview(null);
      setImpactError(null);
      await refresh({ force: true });
      notifyDataChanged(["settlements", "customers", "sales", "engineers"]);
      const savedNumber = data?.settlementNumber || "";
      toastSuccess(
        savedNumber
          ? t("ui.settlementP1WasSavedIt", { p1: formatSettlementRef(savedNumber, t) })
          : t("common.savedSuccessfully"),
      );
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
      setImpactBusy(false);
    }
  };

  const openSettlement = async (settlement: Settlement) => {
    setViewSettlement(settlement);
    setViewLoading(true);
    try {
      const res = await fetch(`/api/settlements/${settlement.id}`, { cache: "no-store" });
      if (res.ok) {
        const detail = (await res.json()) as Settlement;
        if (detail && detail.id) setViewSettlement({ ...settlement, ...detail });
      }
    } catch {
      // the row we already have is enough to show the settlement
    } finally {
      setViewLoading(false);
    }
  };

  const openSettlementEdit = (settlement: Settlement) => {
    setEditTarget(settlement);
    setEditAmount(String(settlement.amount));
    setEditReason(settlement.reason || "");
    setEditError("");
  };

  const handleSettlementEdit = async () => {
    if (!editTarget || editBusy) return;
    const amount = Number(editAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setEditError(t("ui.theAmountMustBeA_2"));
      return;
    }
    if (!editReason.trim()) {
      setEditError(t("ui.theReasonIsRequired"));
      return;
    }
    setEditBusy(true);
    setEditError("");
    try {
      const res = await fetch(`/api/settlements/${editTarget.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, reason: editReason.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = (data && typeof data.error === "string" && data.error) || t("ui.couldNotEditTheSettlement");
        setEditError(message);
        toastError(message);
        return;
      }
      toastSuccess(t("ui.theSettlementWasEdited"));
      setEditTarget(null);
      await fetchData();
      notifyDataChanged(["settlements", "customers"]);
    } catch {
      const message = t("ui.couldNotReachTheServer_2");
      setEditError(message);
      toastError(message);
    } finally {
      setEditBusy(false);
    }
  };

  const handleVerify = async (settlement: Settlement) => {
    // Verification moves money: it posts the settlement to the treasury and
    // shifts the customer's balance. Say so before it happens instead of
    // verifying on a single click.
    const cashEffect = settlement.paymentMethod === "CASH";
    const ok = await confirmAction({
      title: t("ui.verifyTheSettlement"),
      message: t("ui.whatHappensWhenYouVerifyAnOlderSettlement", { p1: formatSettlementRef(settlement.settlementNumber, t), p2: formatNumberByLocale(settlement.amount, locale) })
        + t("ui.theSettlementMovesFromLegacy")
        + (settlement.customer
          ? t("ui.theBalanceOfCustomerP1", { p1: settlement.customer.name, p2: settlement.direction === "SUBTRACTION" ? t("ui.theirDebtWillRise") : t("ui.theirDebtWillFall"), p3: formatNumberByLocale(settlement.amount, locale) })
          : "")
        + (cashEffect
          ? t("ui.aP1VoucherIsCreated", { p1: settlement.direction === "SUBTRACTION" ? t("ui.payment") : t("ui.receipt_2") })
          : t("ui.theSettlementIsNotCash"))
        + t("ui.andIfYouMakeA"),
      confirmLabel: t("ui.verify"),
    });
    if (!ok) return;
    const send = (extra: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string } = {}) =>
      fetch(`/api/settlements/${settlement.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "VERIFIED", postToTreasury: true, ...extra }) });
    let res = await send();
    let data = await res.json().catch(() => ({}));
    if (res.status === 409 && isInsufficientFunds(data)) {
      const acceptance = await askOverdraftAcceptance(askReason, data);
      if (!acceptance) {
        toastError(t("common.cancelledNotice"));
        return;
      }
      res = await send(acceptance);
      data = await res.json().catch(() => ({}));
    }
    if (!res.ok) {
      toastError(apiErrorMessage(data, t));
    } else {
      toastSuccess(t("ui.settlementP1WasApprovedIt", { p1: formatSettlementRef(settlement.settlementNumber, t) }));
    }
    await refresh({ force: true });
    notifyDataChanged(["settlements", "customers", "sales", "engineers"]);
  };

  const handlePostToTreasury = async (s: Settlement) => {
    const ok = await confirmAction({
      title: t("ui.postTheSettlementToThe"),
      message: t("ui.thisSettlementP1IsApproved", { p1: s.settlementNumber, p2: s.direction === "SUBTRACTION" ? t("ui.payment") : t("ui.receipt_2"), p3: formatNumberByLocale(s.amount, locale) }),
      confirmLabel: t("ui.post"),
    });
    if (!ok) return;
    const send = (extra: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string } = {}) =>
      fetch(`/api/settlements/${s.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postToTreasury: true, ...extra }) });
    let res = await send();
    let data = await res.json().catch(() => ({}));
    if (res.status === 409 && isInsufficientFunds(data)) {
      const acceptance = await askOverdraftAcceptance(askReason, data);
      if (!acceptance) {
        toastError(t("common.cancelledNotice"));
        return;
      }
      res = await send(acceptance);
      data = await res.json().catch(() => ({}));
    }
    if (!res.ok) toastError(apiErrorMessage(data, t));
    else toastSuccess(t("common.savedSuccessfully"));
    await refresh({ force: true });
    notifyDataChanged(["settlements", "treasury"]);
  };

  const handleUnverify = async () => {
    if (!unverifyTarget) return;
    if (unverifyReason.trim().length < 3) {
      toastError(t("ui.enterTheReasonForUnverifying"));
      return;
    }
    setUnverifyBusy(true);
    try {
      const res = await fetch(`/api/settlements/${unverifyTarget.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unverify: true, reason: unverifyReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(apiErrorMessage(data, t));
        return;
      }
      toastSuccess(t("ui.theVerificationWasUndoneAnd"));
      setUnverifyTarget(null);
      setUnverifyReason("");
      await refresh({ force: true });
      notifyDataChanged(["settlements", "customers", "treasury"]);
    } finally {
      setUnverifyBusy(false);
    }
  };

  // A settlement is money: the dialog names the record and says exactly what
  // the delete undoes. A verified settlement has already moved the customer's
  // balance and the treasury voucher, and deleting it reverses both; an initial
  // one has posted nothing yet, so the dialog says that instead of promising a
  // reversal that will not happen.
  const handleDelete = (id: string) => {
    const settlement = settlements.find((row) => row.id === id) ?? null;
    setDeleteTarget(settlement);
  };

  const deleteSettlement = async (reason: string) => {
    const target = deleteTarget;
    if (!target) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/settlements/${target.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setDeleteError(apiErrorMessage(data, t));
        return;
      }
      setDeleteTarget(null);
      await refresh({ force: true });
      notifyDataChanged(["settlements", "customers", "sales", "engineers"]);
      toastSuccess(t("common.deletedSuccessfully"));
    } finally {
      setDeleteBusy(false);
    }
  };

  const filtered = settlements.filter(settlement =>
    (!statusFilter || settlement.status === statusFilter) &&
    (!companyFilter || settlement.companyId === companyFilter) &&
    inDateRange(settlement.createdAt, dateFrom, dateTo) &&
    (matchesQuery(settlement.settlementNumber, search) ||
      matchesQuery(settlement.reason, search) ||
      matchesQuery(settlement.customer?.name, search) ||
      matchesQuery(settlement.engineer?.name, search) ||
      matchesQuery(settlement.collector?.name, search))
  );
  const hasActiveFilters = statusFilter !== "" || companyFilter !== "" || dateFrom !== "" || dateTo !== "" || search !== "";
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const netAmount = filtered.reduce(
    (sum, s) => sum + (s.direction === "SUBTRACTION" ? -1 : 1) * (s.amount || 0),
    0
  );
  const collected = filtered
    .filter((s) => s.status === "VERIFIED")
    .reduce((sum, s) => sum + (s.amount || 0), 0);
  const stats = {
    total: filtered.length,
    netAmount,
    pending: filtered.filter((s) => s.status === "INITIAL").length,
    collected,
  };

  const exportSettlements = () => ({
    headers: [
      t("settlements.number"),
      t("common.company"),
      t("settlements.direction"),
      t("settlements.amount"),
      t("settlements.paymentMethod"),
      t("settlements.reason"),
      t("settlements.status"),
      t("settlements.collectedBy"),
      t("common.date"),
    ],
    rows: filtered.map((s) => [
      // The table already hides the raw cuid behind a readable label; the
      // workbook has to say the same thing instead of exporting the id.
      formatSettlementRef(s.settlementNumber, t),
      s.company.name,
      s.direction === "SUBTRACTION" ? t("ui.subtraction") : t("ui.addition"),
      String(s.amount),
      PAYMENT_METHOD_LABELS(t)[s.paymentMethod] || s.paymentMethod,
      s.reason,
      STATUS_LABELS(t)[s.status] || s.status,
      s.collector?.name || "",
      formatEgyptDateISO(s.createdAt),
    ]),
  });

  const INPUT = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500";

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.discrepancies.surface} ${SECTION_THEME.discrepancies.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="discrepancies" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("settlements.title")}</h1>
          </div>
        </div>
        <button onClick={() => { void refresh(); setShowForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700"><Plus size={16} />{t("settlements.newSettlement")}</button>
      </div>

      <StatsCards
        section="discrepancies"
        columns={4}
        stats={[
          { label: t("settlements.stats.total"), value: loading ? "…" : formatNumberAr(stats.total), icon: <CheckCircle2 size={18} />, tone: "sky" },
          { label: t("settlements.stats.netAmount"), value: loading ? "…" : t("ui.p1Egp", { p1: formatNumberAr(stats.netAmount) }), icon: <Wallet size={18} />, tone: stats.netAmount >= 0 ? "emerald" : "rose" },
          { label: t("settlements.stats.pending"), value: loading ? "…" : formatNumberAr(stats.pending), icon: <Clock3 size={18} />, tone: "amber" },
          { label: t("settlements.stats.collected"), value: loading ? "…" : t("ui.p1Egp", { p1: formatNumberAr(stats.collected) }), icon: <BadgeCheck size={18} />, tone: "green" },
        ]}
      />

      <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
        <span className="font-semibold text-slate-900">{t("ui.theTerms")} </span>
        {t("ui.verifySomeoneOtherThanThe")}
      </div>

      <FormModal open={showForm} onClose={() => setShowForm(false)} title={t("settlements.newSettlement")} wide>
        <form noValidate onSubmit={openImpact} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="company" className="block text-sm font-medium text-slate-700 mb-1">{t("common.company")}</label>
            <select id="company"
              value={form.companyId}
              onChange={(e) => {
                const nextCompanyId = e.target.value;
                const scopedCustomers = customersForCompany(customers, nextCompanyId);
                const keepCustomer = scopedCustomers.some((c) => c.id === form.customerId);
                setForm({ ...form, companyId: nextCompanyId, customerId: keepCustomer ? form.customerId : "" });
              }}
              className={INPUT}
              required
            >
              <option value="">{t("settlements.selectCompany")}</option>
              {companies.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
          </div>
          <SelectWithAdd
            label={t("common.customer")}
            value={form.customerId}
            onChange={(v) => setForm({ ...form, customerId: v })}
            options={customersForCompany(customers, form.companyId).map((c) => ({ value: c.id, label: c.name }))}
            placeholder={t("settlements.selectCustomer")}
            quickAddTitle={t("ui.addANewCustomer")}
            quickAddFields={[
              { key: "name", label: t("ui.customerName"), required: true },
              { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx" },
              { key: "email", label: t("ui.email"), type: "email" },
              { key: "address", label: t("ui.address") },
              { key: "city", label: t("ui.city") },
              { key: "customerType", label: t("ui.customerType"), type: "select", options: [{ value: "INDIVIDUAL", label: t("ui.individual") }, { value: "COMPANY", label: t("ui.company") }] },
            ]}
            quickAddEndpoint="/api/customers"
            onQuickAddSuccess={(item) => {
              setCustomers((prev) => [...prev, item]);
              setForm((f) => ({ ...f, customerId: item.id }));
            }}
          />
          {(() => {
            const sel = customers.find((c) => c.id === form.customerId);
            if (sel && (sel.remainingDebt ?? 0) !== 0) {
              const debt = sel.remainingDebt ?? 0;
              const isAddition = form.direction === "ADDITION";
              return (
                <div className={`rounded-lg border px-3 py-2 text-xs font-semibold md:col-span-2 ${debt > 0 ? "border-amber-200 bg-amber-50 text-amber-700" : "border-green-200 bg-green-50 text-green-700"}`}>
                  {debt > 0
                    ? t("ui.p1P2Egp_6", { p1: t("settlements.debtPreview"), p2: formatNumberAr(debt) })
                    : t("ui.p1P2Egp_6", { p1: t("customers.underAccount"), p2: formatNumberAr(Math.abs(debt)) })}
                  {isAddition && (
                    <span className="mt-0.5 block text-xs font-normal text-gray-500">{t("settlements.creditHint")}</span>
                  )}
                </div>
              );
            }
            return null;
          })()}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">{t("common.engineer")}</label>
            <SearchableSelect value={form.engineerId} onChange={(v) => setForm({ ...form, engineerId: v })} options={engineers.map((e) => ({ value: e.id, label: e.name }))} placeholder={t("settlements.selectEngineer")} />
          </div>
          <div>
            <label htmlFor="amount" className="block text-sm font-medium text-slate-700 mb-1">{t("settlements.amount")}</label>
            <input id="amount" type="number" placeholder={t("settlements.amount")} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={INPUT} required min="0" step="0.01" />
          </div>
          <div>
            <label htmlFor="treasury" className="block text-sm font-medium text-slate-700 mb-1">{t("ui.treasury")}</label>
            <select id="treasury"
              value={form.treasuryId}
              onChange={(e) => setForm({ ...form, treasuryId: e.target.value })}
              className={INPUT}
            >
              <option value="">{t("ui.defaultTreasury")}</option>
              {treasuries
                .filter((tr) => !form.companyId || tr.companyId === form.companyId)
                .map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name}
                    {typeof tr.currentBalance === "number" ? ` (${formatNumberAr(tr.currentBalance)} ج.م)` : ""}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label htmlFor="paymentMethod" className="block text-sm font-medium text-slate-700 mb-1">{t("settlements.paymentMethod")}</label>
            <select id="paymentMethod" value={form.paymentMethod === "CASH" ? "CASH" : "CREDIT"} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })} className={INPUT}>
              <option value="CASH">{PAYMENT_METHOD_LABELS(t).CASH}</option>
              <option value="CREDIT">{PAYMENT_METHOD_LABELS(t).CREDIT}</option>
            </select>
          </div>
          <div>
            <label htmlFor="direction" className="block text-sm font-medium text-slate-700 mb-1">{t("settlements.direction")}</label>
            <select id="direction" value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })} className={INPUT}>
              <option value="ADDITION">{t("settlements.directionAddition")}</option>
              <option value="SUBTRACTION">{t("settlements.directionSubtraction")}</option>
            </select>
          </div>
          <div>
            <label htmlFor="reason" className="block text-sm font-medium text-slate-700 mb-1">{t("settlements.reason")}</label>
            <input id="reason" type="text" placeholder={t("settlements.reason")} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={INPUT} required />
          </div>
          <div className="md:col-span-2 flex gap-2">
            <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-sky-600 hover:bg-sky-700 text-white"><Save size={16} /></SubmitButton>
            <button type="button" onClick={() => setShowForm(false)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">{t("common.cancel")}</button>
          </div>
        </form>
      </FormModal>

      <CompanyTabs
        companies={companies}
        value={companyFilter}
        onChange={(v) => { setCompanyFilter(v); setPage(1); }}
        loading={loading}
      />

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none"><SearchInput value={search} onChange={setSearchInput} placeholder={t("settlements.searchPlaceholder")} /></div>
          <FilterSelect value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1); }} options={Object.entries(STATUS_LABELS(t)).map(([value, label]) => ({ value, label }))} allLabel={`${t("settlements.status")} — ${t("common.all")}`} className="md:w-40" />
          <DateRangeFilter from={dateFrom} to={dateTo} onFromChange={(v) => { setDateFrom(v); setPage(1); }} onToChange={(v) => { setDateTo(v); setPage(1); }} />
          {hasActiveFilters && (
            <button onClick={() => { setSearchInput(null); setStatusFilter(""); setCompanyFilter(""); setDateFrom(""); setDateTo(""); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
              {t("common.resetFilters")}
            </button>
          )}
          <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton page="settlements" title={t("settlements.title")} filename="settlements" getRows={exportSettlements} />
            <ExportButton filename="settlements" getExport={exportSettlements} columnTypes={["text", "text", "text", "number", "text", "text", "text", "text", "date"]} disabled={filtered.length === 0} />
          </div>
        </div>
        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <PrinterLoader size="md" label={t("common.loading")} />
          </div>
        )
        : settlements.length === 0 ? (
          <div className="flex min-h-[200px] w-full items-center justify-center px-4 py-8">
            <p className="text-gray-500">{t("common.noData")}</p>
          </div>
        )
        : filtered.length === 0 ? (
          <div className="flex min-h-[200px] w-full items-center justify-center px-4 py-8">
            <p className="text-gray-500">{t("common.noData")}</p>
          </div>
        )
        : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px]">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.number")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.direction")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.amount")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.paymentMethod")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.reason")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.status")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("settlements.collectedBy")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.date")}</th>
                    <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                {paged.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                  </tr>
                )}
                  {paged.map((s) => (
                    <tr key={s.id} className="hover:bg-gray-50">
                      <td className="whitespace-nowrap px-4 py-3 text-sm font-medium"><span dir="ltr">{formatSettlementRef(s.settlementNumber, t)}</span></td>
                      <td className="px-4 py-3 text-sm">{s.company.name}</td>
                      <td className="px-4 py-3 text-sm">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${s.direction === "SUBTRACTION" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}`}>
                          {t(s.direction === "SUBTRACTION" ? "settlements.directionSubtraction" : "settlements.directionAddition")}
                        </span>
                      </td>
                      <td className={`whitespace-nowrap px-4 py-3 text-sm font-medium ${s.direction === "SUBTRACTION" ? "text-red-600" : "text-slate-900"}`}>
                        {signPrefixAr(s.amount, s.direction === "SUBTRACTION" ? "−" : "+")}{formatNumberAr(s.amount)} ج.م
                      </td>
                      <td className="px-4 py-3 text-sm">{PAYMENT_METHOD_LABELS(t)[s.paymentMethod] || s.paymentMethod}</td>
                      <td className="px-4 py-3 text-sm">{formatSettlementReason(s.reason)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${s.status === "VERIFIED" ? "bg-green-100 text-green-800" : "bg-yellow-100 text-yellow-800"}`}>
                          {s.status === "VERIFIED" && "✓ "}{STATUS_LABELS(t)[s.status] || s.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm">{s.collector.name}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-sm"><DateTimeCell value={s.createdAt} /></td>
                      <td className="whitespace-nowrap px-4 py-3 text-sm">
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => void openSettlement(s)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.view")}>
                            {t("common.view")}
                          </button>
                          {/* A settlement is signed and filed like a voucher, so it
                              prints as its own document instead of the screen. */}
                          <a
                            href={`/print/settlement/${encodeURIComponent(s.id)}?lang=${locale === "en" ? "en" : "ar"}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-green-200 bg-green-50 px-2.5 py-1.5 text-xs font-medium text-green-700 transition hover:bg-green-100"
                            title={t("common.print")}
                            aria-label={t("common.print")}
                          >
                            <Printer size={12} />{t("common.print")}
                          </a>
                          {/* New settlements are saved verified; the button stays for
                              the rows that were saved before that, and says so. */}
                          {s.status === "INITIAL" && canVerify && (<button onClick={() => void handleVerify(s)} title={t("ui.thisIsAnOlderSettlementSaved")} className="bg-green-600 text-white px-3 py-1 rounded text-xs hover:bg-green-700"><CheckCircle2 size={14} className="inline-block me-1" />{t("ui.verifyAnOlderSettlement")}</button>)}
                          {s.status === "INITIAL" && (
                            <button
                              onClick={() => openSettlementEdit(s)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                              title={t("ui.editTheAmountOrThe")}
                            >
                              {t("common.edit")}
                            </button>
                          )}
                          {s.status === "INITIAL" && (<button onClick={() => handleDelete(s.id)} className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100" title={t("common.delete")} aria-label={t("common.delete")}><Trash2 size={12} /></button>)}
                          {s.status === "VERIFIED" && s.verifier && (<span className="text-green-600 text-xs">{t("settlements.by")} {s.verifier.name}</span>)}
                          {s.status === "VERIFIED" && s.paymentMethod === "CASH" && s.treasuryTransaction && !s.treasuryTransaction.isDeleted && (<span className="text-xs text-slate-500" title={t("ui.aMovementWasRecordedIn")}>{t("ui.inTheTreasury")}</span>)}
                          {s.status === "VERIFIED" && canVerify && (
                            <button
                              onClick={() => { setUnverifyTarget(s); setUnverifyReason(""); }}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 transition hover:bg-amber-100"
                              title={t("ui.returnsTheSettlementToUnverified")}
                            >
                              <Undo2 size={12} />{t("ui.unverify")}
                            </button>
                          )}
                          {s.status === "VERIFIED" && s.paymentMethod === "CASH" && (!s.treasuryTransaction || s.treasuryTransaction.isDeleted) && (
                            canVerify
                              ? (<button onClick={() => void handlePostToTreasury(s)} className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100" title={t("ui.theSettlementIsApprovedWith")}>{t("ui.noTreasuryEffectPost")}</button>)
                              : (<span className="text-xs text-amber-700">{t("ui.noTreasuryEffect")}</span>)
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filtered.length} pageSize={PAGE_SIZE} />
          </>
        )}
      </div>

      <FormModal open={Boolean(viewSettlement)} onClose={() => setViewSettlement(null)} title={`${t("settlements.title")} — ${viewSettlement ? formatSettlementRef(viewSettlement.settlementNumber, t) : ""}`}>
        {viewSettlement && (
          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-gray-500">{t("ui.company_3")}</dt><dd className="font-medium">{viewSettlement.company?.name || "—"}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.direction")}</dt><dd className="font-medium">{t(viewSettlement.direction === "SUBTRACTION" ? "settlements.directionSubtraction" : "settlements.directionAddition")}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.amount")}</dt><dd className="font-bold">{formatNumberAr(viewSettlement.amount)}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.paymentMethod")}</dt><dd className="font-medium">{PAYMENT_METHOD_LABELS(t)[viewSettlement.paymentMethod] || viewSettlement.paymentMethod}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.reason_2")}</dt><dd className="font-medium">{formatSettlementReason(viewSettlement.reason)}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.status")}</dt><dd className="font-medium">{STATUS_LABELS(t)[viewSettlement.status] || viewSettlement.status}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.collectedBy")}</dt><dd className="font-medium">{viewSettlement.collector?.name || "—"}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.verifiedBy")}</dt><dd className="font-medium">{viewSettlement.verifier?.name || "—"}</dd></div>
            <div><dt className="text-xs text-gray-500">{t("ui.date")}</dt><dd className="font-medium"><DateTimeCell value={viewSettlement.createdAt} /></dd></div>
            {viewLoading && <div className="text-xs text-gray-400">{t("ui.loadingTheDetails")}</div>}
          </dl>
        )}
      </FormModal>

      <FormModal
        open={Boolean(editTarget)}
        onClose={() => { if (!editBusy) setEditTarget(null); }}
        title={t("ui.editTheSettlementP1", { p1: editTarget ? formatSettlementRef(editTarget.settlementNumber, t) : "" })}
      >
        {editTarget && (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900">
              {t("ui.editingIsAvailableWhileThe")}
            </div>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">{t("ui.amount")}</span>
              <input
                type="number"
                min="0"
                step="0.01"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
                dir="ltr"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-gray-600">{t("ui.reason_2")}</span>
              <textarea
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                rows={3}
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            {editError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">{editError}</div>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                disabled={editBusy}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 disabled:opacity-60"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                onClick={() => void handleSettlementEdit()}
                disabled={editBusy}
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {editBusy ? t("ui.saving_2") : t("common.save")}
              </button>
            </div>
          </div>
        )}
      </FormModal>

      <FormModal
        open={Boolean(unverifyTarget)}
        onClose={() => { if (!unverifyBusy) { setUnverifyTarget(null); setUnverifyReason(""); } }}
        title={t("ui.unverifyP1", { p1: unverifyTarget ? formatSettlementRef(unverifyTarget.settlementNumber, t) : "" })}
      >
        {unverifyTarget && (
          <div className="space-y-4 text-sm">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
              <p className="font-semibold">{t("ui.whatWillHappenExactly")}</p>
              <ul className="mt-1 list-disc space-y-1 pe-5">
                {unverifyTarget.customer && (
                  <li>
                    {t("ui.theBalanceOfCustomerP1_2", { p1: unverifyTarget.customer.name })}
                  </li>
                )}
                {unverifyTarget.treasuryTransaction && !unverifyTarget.treasuryTransaction.isDeleted ? (
                  <li>
                    {t("ui.theTreasuryVoucherCreatedAt")}
                  </li>
                ) : (
                  <li>{t("ui.thisSettlementHasNoTreasury")}</li>
                )}
                <li>{t("ui.theSettlementReturnsToInitial")}</li>
              </ul>
            </div>
            <ul className="space-y-1 text-slate-700">
              <li>{t("ui.amount_4")} <span className="font-bold">{formatNumberAr(unverifyTarget.amount)}</span></li>
              <li>{t("ui.customer_4")} <span className="font-medium">{unverifyTarget.customer?.name || "—"}</span></li>
              <li>{t("ui.direction_2")} <span className="font-medium">{t(unverifyTarget.direction === "SUBTRACTION" ? "settlements.directionSubtraction" : "settlements.directionAddition")}</span></li>
            </ul>
            <div>
              <label htmlFor="reasonForUnverifying" className="mb-1 block text-sm font-medium text-slate-700">{t("ui.reasonForUnverifying")}</label>
              <textarea id="reasonForUnverifying"
                value={unverifyReason}
                onChange={(e) => setUnverifyReason(e.target.value)}
                rows={3}
                aria-invalid={unverifyTooShort}
                aria-describedby={unverifyTooShort ? "unverify-reason-hint" : undefined}
                className={`w-full rounded-lg border px-3 py-2 text-sm ${unverifyTooShort ? "border-rose-300 bg-rose-50/40" : "border-gray-300"}`}
                placeholder={t("ui.exampleItWasCalculatedOn")}
              />
              {/* The same line the delete dialog shows, so the two dialogs behave
                  the same way: a locked button always says why it is locked. */}
              {unverifyTooShort && unverifyReason.trim().length > 0 && (
                <p id="unverify-reason-hint" className="mt-1 text-xs font-medium text-rose-600">
                  {t("ui.writeAReasonOfAt", { p1: 3 })}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {unverifyTooShort && !unverifyBusy && (
                <span className="me-auto text-xs font-medium text-rose-600">{t("ui.theButtonStaysLockedUntil")}</span>
              )}
              <button type="button" onClick={() => { setUnverifyTarget(null); setUnverifyReason(""); }} disabled={unverifyBusy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
                {t("common.cancel")}
              </button>
              <button type="button" onClick={() => void handleUnverify()} disabled={unverifyBusy || unverifyTooShort} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
                {unverifyBusy ? t("ui.cancelling") : t("ui.unverify")}
              </button>
            </div>
          </div>
        )}
      </FormModal>

      <GuardedDeleteDialog
        open={Boolean(deleteTarget)}
        title={t("common.delete")}
        subject={
          deleteTarget
            ? `${deleteTarget.settlementNumber} · ${formatNumberAr(Number(deleteTarget.amount))} ج.م${
                deleteTarget.customer?.name ? ` · ${deleteTarget.customer.name}` : ""
              }`
            : undefined
        }
        consequences={
          deleteTarget?.status === "VERIFIED"
            ? [
                t("ui.theSettlementIsDeleted"),
                t("ui.theTreasuryVoucherItCreatedIsReturned"),
                t("ui.theCustomerBalanceItMovedIsReturned"),
              ]
            : [
                t("ui.theSettlementIsDeleted"),
                t("ui.nothingWasPostedYetSoNothingIsReversed"),
              ]
        }
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => {
          if (deleteBusy) return;
          setDeleteTarget(null);
          setDeleteError(null);
        }}
        onConfirm={(reason) => void deleteSettlement(reason)}
      />

      {mismatch && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={t("settlements.mismatchTitle")}>
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-bold text-slate-900">{t("settlements.mismatchTitle")}</h2>
            <p className="mt-2 text-sm text-slate-700">{mismatch.message}</p>
            <dl className="mt-4 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs text-slate-500">{t("settlements.mismatchExpected")}</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{formatNumberByLocale(mismatch.expected, locale)}</dd>
              </div>
              <div className="rounded-xl bg-slate-50 p-3">
                <dt className="text-xs text-slate-500">{t("settlements.mismatchActual")}</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">{formatNumberByLocale(mismatch.actual, locale)}</dd>
              </div>
              <div className={`rounded-xl p-3 ${mismatch.difference > 0 ? "bg-amber-50" : "bg-rose-50"}`}>
                <dt className="text-xs text-slate-500">{t("settlements.mismatchDifference")}</dt>
                <dd className={`mt-1 text-lg font-bold ${mismatch.difference > 0 ? "text-amber-700" : "text-rose-700"}`}>
                  {formatNumberByLocale(mismatch.difference, locale)}
                </dd>
              </div>
            </dl>
            <p className="mt-4 text-sm text-slate-600">{t("settlements.mismatchQuestion")}</p>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setMismatch(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
                {t("common.cancel")}
              </button>
              <button type="button" onClick={() => void resolveMismatch("CREDIT_BALANCE")} className="rounded-lg border border-blue-300 bg-blue-50 px-4 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100">
                {t("settlements.mismatchCredit")}
              </button>
              <button type="button" onClick={() => void resolveMismatch("CASH_REFUND")} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700">
                {t("settlements.mismatchRefund")}
              </button>
            </div>
          </div>
        </div>
      )}

      <ImpactPreviewDialog
        open={impactLoading || Boolean(impactPreview) || Boolean(impactError)}
        preview={impactPreview}
        loading={impactLoading}
        busy={impactBusy}
        error={impactError}
        onCancel={() => {
          if (impactBusy) return;
          pendingPayload.current = null;
          setImpactPreview(null);
          setImpactError(null);
        }}
        onConfirm={() => void handleCreate()}
      />
    </div>
  );
}
