"use client";

import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { formatEgyptDateISO } from "@/lib/datetime";

import { localizeJournalDescription } from "@/lib/journal-description";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import IntentLink from "@/components/IntentLink";
import { useI18n, type TFn } from "@/i18n/context";
import { formatNumberByLocale, signPrefixAr } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import Pagination from "@/components/Pagination";
import SelectWithAdd from "@/components/SelectWithAdd";
import SearchableSelect from "@/components/SearchableSelect";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { useSaveOnce } from "@/lib/use-save-once";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { treasuryKpiText } from "@/lib/treasury-kpi";
import { treasuryMoneyFormatter as moneyFormatter } from "@/components/reports/format";
import InvestorMonthNotice from "@/components/treasury/InvestorMonthNotice";
import { pickDefaultCompanyId } from "@/lib/default-company";
import type { PartyBalanceSummary } from "@/lib/treasury-party-balance";
import VoucherDeleteDialog from "@/components/treasury/VoucherDeleteDialog";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";
import SortableTh from "@/components/SortableTh";
import { apiErrorMessage } from "@/lib/api-client";
import RowAction from "@/components/RowAction";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  Plus,
  Printer,
  RotateCcw,
  Landmark,
  AlertTriangle,
  Trash2,
  X,
  Users,
  Truck,
  Wallet,
  TrendingUp,
  Receipt,
  Wrench,
  Home,
  MoreHorizontal,
  CheckCircle2,
  Sparkles,
  Pencil,
  FileText,
} from "lucide-react";
import DateField from "@/components/DateField";

interface TreasuryItem {
  id: string;
  companyId: string | null;
  code: string;
  name: string;
  type: "CASH" | "BANK" | "CUSTODY";
  currency: string;
  openingBalance: number;
  currentBalance: number;
  allowNegative: boolean;
  isDefault: boolean;
  isActive: boolean;
  company?: { id: string; name: string; nameAr: string | null } | null;
  _count?: { transactions: number };
  /** Vouchers that still move money (not cancelled, not deleted). */
  activeTransactionsCount?: number;
}

interface TreasuryTxItem {
  id: string;
  voucherNumber: string;
  companyId: string;
  treasuryId: string;
  direction: "IN" | "OUT";
  voucherType: "RECEIPT" | "PAYMENT" | "TRANSFER";
  status: "PENDING" | "POSTED" | "CANCELLED";
  amount: number;
  currency: string;
  balanceAfter: number | null;
  transactionDate: string;
  description: string;
  partyType: string;
  /** Which company a shared-treasury movement was for. */
  beneficiaryCompanyId?: string | null;
  beneficiaryCompany?: { id: string; name: string; nameAr: string | null } | null;
  reversedTransactionId: string | null;
  isReversed?: boolean;
  reversedByVoucherNumber?: string | null;
  /** This row is a reversal whose original was already deleted, so it is alone. */
  reversalOriginalDeleted?: boolean;
  isDeleted?: boolean;
  deleteReason?: string | null;
  deletedAt?: string | null;
  deletedBy?: string | null;
  editedAt?: string | null;
  editedBy?: string | null;
  treasury?: {
    id: string;
    name: string;
    code: string;
    type: string;
    currency: string;
    /** null on the shared treasury. */
    companyId?: string | null;
  };
  company?: { id: string; name: string; nameAr: string | null };
  customer?: { id: string; name: string } | null;
  supplier?: { id: string; name: string } | null;
  employee?: { id: string; code: string; fullName: string; fullNameAr: string | null } | null;
  advance?: { id: string; amount: number; status: string } | null;
  loan?: { id: string; totalAmount: number; status: string } | null;
  investor?: { id: string; name: string } | null;
  contract?: {
    id: string;
    contractNumber: string;
    contractType: string;
    value: number;
    amountPaid: number;
  } | null;
  employeePaymentKind?: "SALARY" | "ADVANCE" | "LOAN" | null;
  expenseCategory?: { id: string; name: string } | null;
  createdByUser?: { id: string; name: string } | null;
}

/**
 * Shared-treasury movements posted for the company in view. They are reported on
 * their own, never added to that company's treasury totals: the money moved from
 * the shared treasury, not from the company's own cash.
 */
interface BeneficiaryBlock {
  companyId: string;
  companyName: string | null;
  totalIn: number;
  totalOut: number;
  rows: Array<{
    id: string;
    voucherNumber: string;
    direction: "IN" | "OUT";
    voucherType: string;
    amount: number;
    transactionDate: string;
    description: string;
    treasuryName: string;
  }>;
}

interface TreasuryAuditItem {
  id: string;
  action: string;
  actorId: string;
  actorName?: string | null;
  reason?: string | null;
  oldValues?: unknown;
  newValues?: unknown;
  createdAt: string;
}

interface SimpleOption {
  id: string;
  name: string;
  companyId?: string;
}

interface PartyOptions {
  employees: Array<{
    id: string;
    code: string;
    fullName: string;
    fullNameAr: string | null;
    companyId: string;
    status: string;
  }>;
  investors: Array<{ id: string; name: string; companyId: string | null }>;
  contracts: Array<{
    id: string;
    contractNumber: string;
    contractType: string;
    status: string;
    startDate: string;
    endDate: string;
    value: number;
    amountPaid: number;
    customer: { id: string; name: string } | null;
  }>;
  loans: Array<{
    id: string;
    employeeId: string;
    totalAmount: number;
    monthlyAmount: number;
    installmentCount: number;
    status: string;
    startDate: string;
    disbursedAt: string | null;
    Employee: { id: string; code: string; fullName: string; fullNameAr: string | null };
  }>;
}

const EMPTY_PARTY_OPTIONS: PartyOptions = {
  employees: [],
  investors: [],
  contracts: [],
  loans: [],
};

const MAINTENANCE_CONTRACT_TYPES = new Set([
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "VISIT",
  "WARRANTY",
]);

const PARTY_LABELS = (t: TFn): Record<string, string> => ({
  CUSTOMER: t("ui.customer"),
  SUPPLIER: t("ui.supplier"),
  EXPENSE: t("ui.expense"),
  ENGINEER: t("ui.engineer"),
  EMPLOYEE: t("ui.employee_3"),
  INVESTOR: t("ui.investor_2"),
  MAINTENANCE_CONTRACT: t("ui.maintenanceContract"),
  RENTAL: t("ui.rentalContract"),
  SETTLEMENT: t("ui.settlement"),
  WORKSHOP: t("ui.workshop"),
  OTHER: t("ui.other"),
});

const EMPLOYEE_PAYMENT_KIND_LABELS = (t: TFn): Record<string, string> => ({
  SALARY: t("ui.salary"),
  ADVANCE: t("ui.advance"),
  LOAN: t("ui.loan"),
});

const TREASURY_TYPE_LABELS = (t: TFn): Record<string, string> => ({
  CASH: t("ui.cash"),
  BANK: t("ui.bankAccount"),
  CUSTODY: t("ui.custody"),
});

export default function TreasuryPage() {
  const { t, locale } = useI18n();
  const { canAct, roleKey } = usePermissions();
  const { success: toastSuccess, error: toastError } = useToast();
  const askReason = useReasonConfirm();
  const confirmAction = useConfirm();
  const canAdd = canAct("treasury", "add");
  const canEdit = canAct("treasury", "edit");
  const canDelete = canAct("treasury", "delete");

  const [companies, setCompanies] = useState<CompanyTabOption[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [allTreasuries, setAllTreasuries] = useState<TreasuryItem[]>([]);
  const isGroupManager = roleKey === "GENERAL_MANAGER" || allTreasuries.some((tr) => tr.companyId === null);
  const [transactions, setTransactions] = useState<TreasuryTxItem[]>([]);
  const [summary, setSummary] = useState({ totalIn: 0, totalOut: 0, netFlow: 0 });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [totalRows, setTotalRows] = useState(0);
  // The order the whole ledger is read in, newest first to start with.
  const [sort, setSort] = useState<{ field: string; dir: "asc" | "desc" }>({ field: "transactionDate", dir: "desc" });
  const [beneficiary, setBeneficiary] = useState<BeneficiaryBlock | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const fetchSeqRef = useRef(0);

  // Filters
  const [selectedTreasuryId, setSelectedTreasuryId] = useState("");
  const [voucherTypeFilter, setVoucherTypeFilter] = useState("");
  const [search, setSearch] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [editTx, setEditTx] = useState<TreasuryTxItem | null>(null);
  const [editReason, setEditReason] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editTreasuryId, setEditTreasuryId] = useState("");
  const [editAudits, setEditAudits] = useState<TreasuryAuditItem[]>([]);
  /** The refusal from the last save attempt, shown in the dialog. */
  const [editError, setEditError] = useState("");
  /** One save at a time: a double press used to send the edit twice. */
  const [editingTx, setEditingTx] = useState(false);
  /** The id this dialog's save sends, so a retry is recognised as the same edit. */
  const editRequestIdRef = useRef<string | null>(null);
  const [reverseTx, setReverseTx] = useState<TreasuryTxItem | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseError, setReverseError] = useState("");
  const [deleteTx, setDeleteTx] = useState<TreasuryTxItem | null>(null);
  // A refused voucher delete leaves a banner that stays after the dialog closes:
  // the answer has to outlive the click, or it reads as a click that did nothing.
  const [voucherDeleteBlocked, setVoucherDeleteBlocked] = useState<{ name: string; message: string } | null>(null);
  // What the voucher about to be saved will change, worked out by the server.
  const [impactPreview, setImpactPreview] = useState<ImpactPreview | null>(null);
  const [impactError, setImpactError] = useState<string | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [impactBusy, setImpactBusy] = useState(false);
  const pendingVoucherRef = useRef<Record<string, unknown> | null>(null);

  // Reference lists for modals
  const [customers, setCustomers] = useState<SimpleOption[]>([]);
  const [suppliers, setSuppliers] = useState<SimpleOption[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<SimpleOption[]>([]);
  const [partyOptions, setPartyOptions] = useState<PartyOptions>(EMPTY_PARTY_OPTIONS);

  // Modals
  const [voucherModal, setVoucherModal] = useState<null | "RECEIPT" | "PAYMENT">(null);
  const [transferModal, setTransferModal] = useState(false);
  const [addTreasuryModal, setAddTreasuryModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  /** One transfer at a time, synchronously: a second click sends nothing. */
  const transferSave = useSaveOnce();
  const [errorMsg, setErrorMsg] = useState("");

  // Voucher form state
  const [formCompanyId, setFormCompanyId] = useState("");
  const [formTreasuryId, setFormTreasuryId] = useState("");
  const [formPartyType, setFormPartyType] = useState("OTHER");
  const [formCustomerId, setFormCustomerId] = useState("");
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formEmployeeId, setFormEmployeeId] = useState("");
  const [formEmployeePaymentKind, setFormEmployeePaymentKind] = useState<"SALARY" | "ADVANCE">("SALARY");
  const [formDeductMonth, setFormDeductMonth] = useState(() => String(new Date().getMonth() + 1));
  const [formDeductYear, setFormDeductYear] = useState(() => String(new Date().getFullYear()));
  const voucherRequestIdRef = useRef<string | null>(null);
  const [formInvestorId, setFormInvestorId] = useState("");
  const [formContractId, setFormContractId] = useState("");
  const [formExpenseCategoryId, setFormExpenseCategoryId] = useState("");
  const [formAmount, setFormAmount] = useState("");
  const [formDate, setFormDate] = useState(() => formatEgyptDateISO(new Date()));
  const [formDescription, setFormDescription] = useState("");
  const [partyBalanceState, setPartyBalanceState] = useState<{
    key: string;
    data: PartyBalanceSummary;
  } | null>(null);
  const [partyBalanceFetchingKey, setPartyBalanceFetchingKey] = useState<string | null>(null);

  // Transfer form state
  const [trFromId, setTrFromId] = useState("");
  const [trToId, setTrToId] = useState("");
  const [trAmount, setTrAmount] = useState("");
  const [trDate, setTrDate] = useState(() => formatEgyptDateISO(new Date()));
  const [trDescription, setTrDescription] = useState("");

  // Add treasury form state
  const [newTrName, setNewTrName] = useState("");
  const [newTrCode, setNewTrCode] = useState("");
  const [newTrType, setNewTrType] = useState<"CASH" | "BANK" | "CUSTODY">("CASH");
  const [newTrOpening, setNewTrOpening] = useState("0");
  const [newTrAllowNegative, setNewTrAllowNegative] = useState(true);
  const [newTrIsDefault, setNewTrIsDefault] = useState(false);

  useEffect(() => {
    Promise.all([
      fetch("/api/companies").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/customers?fields=id,name").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/suppliers").then((r) => (r.ok ? r.json() : [])),
      fetch("/api/expense-categories").then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([comps, custs, supps, cats]) => {
        if (Array.isArray(comps)) setCompanies(comps);
        if (Array.isArray(custs)) setCustomers(custs);
        if (Array.isArray(supps)) setSuppliers(supps);
        if (Array.isArray(cats)) setExpenseCategories(cats);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    if (!voucherModal || !formCompanyId) return;

    let cancelled = false;
    fetch(`/api/treasury/party-options?companyId=${encodeURIComponent(formCompanyId)}`)
      .then(async (res) => (res.ok ? res.json() : EMPTY_PARTY_OPTIONS))
      .then((data) => {
        if (!cancelled) setPartyOptions(data && typeof data === "object" ? data : EMPTY_PARTY_OPTIONS);
      })
      .catch(() => {
        if (!cancelled) setPartyOptions(EMPTY_PARTY_OPTIONS);
      });

    return () => {
      cancelled = true;
    };
  }, [voucherModal, formCompanyId]);

  const selectedPartyId = useMemo(() => {
    if (!voucherModal) return "";
    if (formPartyType === "CUSTOMER") return formCustomerId;
    if (formPartyType === "SUPPLIER") return formSupplierId;
    if (formPartyType === "EMPLOYEE") return formEmployeeId;
    if (formPartyType === "INVESTOR") return formInvestorId;
    if (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") return formContractId;
    return "";
  }, [
    voucherModal,
    formPartyType,
    formCustomerId,
    formSupplierId,
    formEmployeeId,
    formInvestorId,
    formContractId,
  ]);

  const currentPartyBalanceKey =
    voucherModal && formCompanyId && selectedPartyId
      ? `${formCompanyId}:${formPartyType}:${selectedPartyId}:${voucherModal}`
      : "";

  useEffect(() => {
    if (!currentPartyBalanceKey || !voucherModal || !formCompanyId || !selectedPartyId) return;

    const controller = new AbortController();
    let cancelled = false;
    const key = currentPartyBalanceKey;
    const qs = new URLSearchParams({
      companyId: formCompanyId,
      partyType: formPartyType,
      partyId: selectedPartyId,
      voucherType: voucherModal,
    });

    fetch(`/api/treasury/party-balance?${qs.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (res) => (res.ok ? ((await res.json()) as PartyBalanceSummary) : null))
      .then((data) => {
        if (!cancelled && data) {
          setPartyBalanceState({ key, data });
        }
      })
      .catch(() => { })
      .finally(() => {
        if (!cancelled) {
          setPartyBalanceFetchingKey((prev) => (prev === key ? null : prev));
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [currentPartyBalanceKey, voucherModal, formCompanyId, formPartyType, selectedPartyId]);

  const activePartyBalance =
    currentPartyBalanceKey && partyBalanceState?.key === currentPartyBalanceKey
      ? partyBalanceState.data
      : null;
  const isPartyBalanceLoading =
    Boolean(currentPartyBalanceKey) &&
    !activePartyBalance &&
    partyBalanceFetchingKey === currentPartyBalanceKey;

  const searchParams = useSearchParams();
  const router = useRouter();
  const linkCustomer = searchParams.get("customer") ?? "";
  const linkSupplier = searchParams.get("supplier") ?? "";

  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const txParams = new URLSearchParams();
      // Links from a customer or a supplier arrive as ?customer= / ?supplier=.
      if (linkCustomer) txParams.set("customer", linkCustomer);
      if (linkSupplier) txParams.set("supplier", linkSupplier);
      if (companyId) {
        txParams.set("companyId", companyId);
        txParams.set("beneficiaryOf", companyId);
      }
      if (selectedTreasuryId) txParams.set("treasuryId", selectedTreasuryId);
      if (voucherTypeFilter) txParams.set("voucherType", voucherTypeFilter);
      if (search.trim()) txParams.set("search", search.trim());
      if (fromDate) txParams.set("from", fromDate);
      if (toDate) txParams.set("to", toDate);
      if (includeDeleted) txParams.set("includeDeleted", "true");
      txParams.set("sort", sort.field);
      txParams.set("dir", sort.dir);
      txParams.set("page", String(page));
      txParams.set("pageSize", String(pageSize));

      // Fetch all accessible treasuries once per refresh so switching tabs or
      // picking a different company inside Voucher/Transfer modals always has
      // the full up-to-date list of treasuries without extra round trips.
      const [trRes, txRes] = await Promise.all([
        fetch("/api/treasury", { cache: "no-store" }),
        fetch(`/api/treasury/transactions?${txParams.toString()}`, { cache: "no-store" }),
      ]);
      if (!txRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await txRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        return;
      }

      if (seq !== fetchSeqRef.current) return;

      if (trRes.ok) {
        const trData = await trRes.json();
        setAllTreasuries(Array.isArray(trData) ? trData : []);
      }
      if (txRes.ok) {
        const txData = await txRes.json();
        setTransactions(Array.isArray(txData?.transactions) ? txData.transactions : []);
        setSummary(txData?.summary ?? { totalIn: 0, totalOut: 0, netFlow: 0 });
        setTotalRows(Number(txData?.total ?? 0));
        setBeneficiary(txData?.beneficiary ?? null);
      }
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [companyId, selectedTreasuryId, voucherTypeFilter, search, fromDate, toDate, includeDeleted, page, pageSize, sort.field, sort.dir]);

  const { refresh, refreshing } = useAutoRefresh(fetchData, ["treasury", "expenses", "settlements", "hr"]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const treasuries = useMemo(
    () => (companyId ? allTreasuries.filter((tr) => tr.companyId === companyId) : allTreasuries),
    [allTreasuries, companyId],
  );

  const totalBalance = useMemo(
    () => treasuries.reduce((sum, item) => sum + item.currentBalance, 0),
    [treasuries],
  );

  /** The balance card is opening balances plus movement, and says so on the card. */
  const totalOpening = useMemo(
    () => treasuries.reduce((sum, item) => sum + (item.openingBalance || 0), 0),
    [treasuries],
  );

  // ت13: a card must never show 0 while the figures are unknown. Loading draws the
  // skeleton, a failed load draws an em dash, and only real numbers draw a number.
  const kpiSkeleton = <span className="inline-block h-6 w-24 animate-pulse rounded bg-white/70 align-middle" />;
  const kpiText = (value: number) => treasuryKpiText(loading, loadError, value, (v) => moneyFormatter(v, locale));

  const formCompanyTreasuries = useMemo(() => {
    if (!formCompanyId) return allTreasuries;
    return allTreasuries
      .filter((tr) => tr.companyId === formCompanyId || tr.companyId === null)
      .sort((a, b) => {
        const aOwn = a.companyId === formCompanyId ? 0 : 1;
        const bOwn = b.companyId === formCompanyId ? 0 : 1;
        if (aOwn !== bOwn) return aOwn - bOwn;
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [allTreasuries, formCompanyId]);

  const selectedFormTreasury = useMemo(
    () => allTreasuries.find((tr) => tr.id === formTreasuryId) ?? null,
    [allTreasuries, formTreasuryId],
  );

  const formSuppliers = useMemo(
    () => suppliers.filter((s) => !formCompanyId || s.companyId === formCompanyId),
    [suppliers, formCompanyId],
  );

  const formExpenseCategories = useMemo(
    () => expenseCategories.filter((c) => !formCompanyId || c.companyId === formCompanyId),
    [expenseCategories, formCompanyId],
  );

  const maintenanceContracts = useMemo(
    () => partyOptions.contracts.filter((c) => MAINTENANCE_CONTRACT_TYPES.has(c.contractType)),
    [partyOptions.contracts],
  );

  const rentalContracts = useMemo(
    () => partyOptions.contracts.filter((c) => c.contractType === "RENTAL"),
    [partyOptions.contracts],
  );

  const selectedContract = useMemo(
    () => partyOptions.contracts.find((c) => c.id === formContractId) ?? null,
    [partyOptions.contracts, formContractId],
  );

  const contractRemaining = selectedContract
    ? Math.max(Number(selectedContract.value) - Number(selectedContract.amountPaid), 0)
    : 0;

  const employeeOptionLabel = (employee: { code: string; fullName: string; fullNameAr: string | null }) =>
    `${employee.fullNameAr || employee.fullName} (${employee.code})`;

  const contractOptionLabel = (contract: (typeof partyOptions.contracts)[number]) =>
    t("ui.p1P2P3", { p1: contract.contractNumber, p2: contract.customer?.name || t("ui.noCustomer"), p3: contract.contractType });

  const partyDisplayName = (tx: TreasuryTxItem) => {
    if (tx.employee) {
      const base = tx.employee.fullNameAr || tx.employee.fullName;
      const kind = tx.employeePaymentKind ? ` - ${EMPLOYEE_PAYMENT_KIND_LABELS(t)[tx.employeePaymentKind]}` : "";
      return `${base}${kind}`;
    }
    if (tx.investor) return tx.investor.name;
    if (tx.contract) return t("ui.contractP1", { p1: tx.contract.contractNumber });
    return (
      tx.customer?.name ||
      tx.supplier?.name ||
      tx.expenseCategory?.name ||
      PARTY_LABELS(t)[tx.partyType] ||
      tx.partyType
    );
  };

  const pickDefaultTreasuryForCompany = useCallback(
    (cid: string) => {
      const matching = allTreasuries.filter((tr) => tr.companyId === cid || tr.companyId === null);
      return (
        matching.find((tr) => tr.companyId === cid && tr.isDefault) ||
        matching.find((tr) => tr.companyId === cid) ||
        matching.find((tr) => tr.isDefault) ||
        matching[0] ||
        null
      );
    },
    [allTreasuries],
  );

  const openVoucherModal = (type: "RECEIPT" | "PAYMENT") => {
    const defaultComp =
      pickDefaultCompanyId(companies, companyId) || allTreasuries.find((tr) => tr.companyId)?.companyId || "";
    const defTr = pickDefaultTreasuryForCompany(defaultComp);
    const todayIso = formatEgyptDateISO(new Date());
    const now = new Date();
    voucherRequestIdRef.current = null;
    setFormCompanyId(defaultComp);
    setFormTreasuryId(defTr?.id || "");
    setFormPartyType(type === "RECEIPT" ? "CUSTOMER" : "SUPPLIER");
    setFormCustomerId("");
    setFormSupplierId("");
    setFormEmployeeId("");
    setFormEmployeePaymentKind("SALARY");
    setFormDeductMonth(String(now.getMonth() + 1));
    setFormDeductYear(String(now.getFullYear()));
    setFormInvestorId("");
    setFormContractId("");
    setFormExpenseCategoryId("");
    setFormAmount("");
    setFormDate(todayIso);
    setFormDescription("");
    setErrorMsg("");
    setVoucherModal(type);
  };

  const openTransferModal = () => {
    const defaultComp =
      pickDefaultCompanyId(companies, companyId) || allTreasuries.find((tr) => tr.companyId)?.companyId || "";
    const compTreasuries = allTreasuries.filter(
      (tr) => tr.companyId === defaultComp || tr.companyId === null,
    );
    setFormCompanyId(defaultComp);
    setTrFromId(compTreasuries[0]?.id || "");
    setTrToId(compTreasuries[1]?.id || "");
    setTrAmount("");
    setTrDate(formatEgyptDateISO(new Date()));
    setTrDescription("");
    setErrorMsg("");
    setTransferModal(true);
  };

  const openAddTreasuryModal = () => {
    setFormCompanyId(companyId || pickDefaultCompanyId(companies));
    setNewTrName("");
    setNewTrCode("");
    setNewTrType("CASH");
    setNewTrOpening("0");
    setNewTrAllowNegative(true);
    setNewTrIsDefault(false);
    setErrorMsg("");
    setAddTreasuryModal(true);
  };

  const markPartyLoading = (partyType: string, partyId: string) => {
    setPartyBalanceFetchingKey(
      voucherModal && formCompanyId && partyId
        ? `${formCompanyId}:${partyType}:${partyId}:${voucherModal}`
        : null,
    );
  };

  const selectParty = (partyType: string) => {
    setFormPartyType(partyType);
    setFormCustomerId("");
    setFormSupplierId("");
    setFormEmployeeId("");
    setFormEmployeePaymentKind("SALARY");
    setFormInvestorId("");
    setFormContractId("");
    setFormExpenseCategoryId("");
    setFormAmount("");
    setPartyBalanceFetchingKey(null);
  };

  const selectContract = (contractId: string) => {
    setFormContractId(contractId);
    markPartyLoading(formPartyType, contractId);
    const contract = partyOptions.contracts.find((item) => item.id === contractId);
    if (contract) {
      setFormAmount(String(Math.max(Number(contract.value) - Number(contract.amountPaid), 0)));
    }
  };

  const handleVoucherSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    if (!voucherModal || submitting) return;
    setErrorMsg("");

    if (!formCompanyId) {
      setErrorMsg(t("ui.chooseTheCompanyFirst"));
      return;
    }
    if (!formTreasuryId) {
      setErrorMsg(t("ui.chooseTheTreasuryFirst"));
      return;
    }
    if (!Number.isFinite(Number(formAmount)) || Number(formAmount) <= 0) {
      setErrorMsg(t("ui.theAmountMustBeA"));
      return;
    }
    if (!formDate) {
      setErrorMsg(t("ui.chooseTheMovementDateFirst"));
      return;
    }
    if (!formDescription.trim()) {
      setErrorMsg(t("ui.theDescriptionIsRequired"));
      return;
    }
    const selectedTr = allTreasuries.find((tr) => tr.id === formTreasuryId);
    if (
      voucherModal === "PAYMENT" &&
      selectedTr &&
      !selectedTr.allowNegative &&
      formPartyType !== "EMPLOYEE" &&
      Number(formAmount) > Number(selectedTr.currentBalance)
    ) {
      setErrorMsg(
        t("ui.theTreasuryBalanceP1Egp", { p1: formatNumberByLocale(Number(selectedTr.currentBalance), locale) }),
      );
      return;
    }
    if (formPartyType === "CUSTOMER" && !formCustomerId) {
      setErrorMsg(t("ui.chooseTheCustomerFirst"));
      return;
    }
    if (formPartyType === "SUPPLIER" && !formSupplierId) {
      setErrorMsg(t("ui.chooseTheSupplierFirst"));
      return;
    }
    if (formPartyType === "EMPLOYEE" && !formEmployeeId) {
      setErrorMsg(t("ui.chooseTheEmployeeFirst_2"));
      return;
    }
    if (
      formPartyType === "EMPLOYEE" &&
      (!Number.isFinite(Number(formAmount)) || Number(formAmount) <= 0)
    ) {
      setErrorMsg(t("ui.enterAValidAmountGreater"));
      return;
    }
    if (formPartyType === "INVESTOR" && !formInvestorId) {
      setErrorMsg(t("ui.chooseTheInvestorFirst"));
      return;
    }
    if (
      (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") &&
      !formContractId
    ) {
      setErrorMsg(t("ui.chooseTheContractFirst"));
      return;
    }
    if (
      selectedContract &&
      (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") &&
      Number(formAmount) > contractRemaining
    ) {
      setErrorMsg(t("ui.theAmountIsMoreThan"));
      return;
    }

    if (!voucherRequestIdRef.current) {
      voucherRequestIdRef.current = globalThis.crypto.randomUUID();
    }

    const payload = {
        companyId: formCompanyId,
        treasuryId: formTreasuryId || undefined,
        voucherType: voucherModal,
        partyType: formPartyType,
        customerId: formPartyType === "CUSTOMER" ? formCustomerId || undefined : undefined,
        supplierId: formPartyType === "SUPPLIER" ? formSupplierId || undefined : undefined,
        employeeId: formPartyType === "EMPLOYEE" ? formEmployeeId || undefined : undefined,
        employeePaymentKind: formPartyType === "EMPLOYEE" ? formEmployeePaymentKind : undefined,
        deductMonth:
          formPartyType === "EMPLOYEE" && formEmployeePaymentKind === "ADVANCE"
            ? Number(formDeductMonth)
            : undefined,
        deductYear:
          formPartyType === "EMPLOYEE" && formEmployeePaymentKind === "ADVANCE"
            ? Number(formDeductYear)
            : undefined,
        investorId: formPartyType === "INVESTOR" ? formInvestorId || undefined : undefined,
        contractId:
          formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL"
            ? formContractId || undefined
            : undefined,
        expenseCategoryId: formPartyType === "EXPENSE" ? formExpenseCategoryId || undefined : undefined,
        amount: Number(formAmount),
        transactionDate: formDate,
        description: formDescription,
        allowNegativeOverride: formPartyType === "EMPLOYEE",
        clientRequestId: voucherRequestIdRef.current,
    };
    // Nothing is posted until the window has shown what it will change. The
    // preview runs the same save and rolls it back, so the figures on screen are
    // the figures the save will write.
    await openVoucherImpact(payload);
  };

  const openVoucherImpact = async (payload: Record<string, unknown>) => {
    pendingVoucherRef.current = payload;
    setImpactPreview(null);
    setImpactError(null);
    setImpactLoading(true);
    try {
      const res = await fetch("/api/treasury/transactions/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setImpactError(apiErrorMessage(data, t, "ui.couldNotPrepareTheEffect"));
        return;
      }
      setImpactPreview(data as ImpactPreview);
    } catch {
      setImpactError(t("ui.anErrorOccurredWhileContacting"));
    } finally {
      setImpactLoading(false);
    }
  };

  const submitVoucherPayload = async (payload: Record<string, unknown>) => {
    setSubmitting(true);
    setImpactBusy(true);
    try {
      let res = await fetch("/api/treasury/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      let data = await res.json();
      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          setErrorMsg(data.error || t("ui.theOperationWasCancelled"));
          return;
        }
        res = await fetch("/api/treasury/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, ...acceptance }),
        });
        data = await res.json();
      }
      if (res.status === 409 && typeof data.code === "string" && data.code.endsWith("_CONFIRM_REQUIRED")) {
        const ok = await confirmAction({
          title: t("ui.warningPleaseConfirm"),
          message: data.error || t("ui.doYouWantToContinue"),
          confirmLabel: t("ui.confirmAndContinue"),
        });
        if (!ok) {
          setErrorMsg(data.error || t("ui.theOperationWasCancelled"));
          return;
        }
        res = await fetch("/api/treasury/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, confirmWarnings: true }),
        });
        data = await res.json();
      }
      if (!res.ok) {
        setErrorMsg(data.error || t("ui.couldNotSaveTheVoucher"));
        return;
      }
      voucherRequestIdRef.current = null;
      pendingVoucherRef.current = null;
      setImpactPreview(null);
      setImpactError(null);
      setVoucherModal(null);
      await fetchData();
      notifyDataChanged([
        "treasury",
        "expenses",
        "settlements",
        "customers",
        "suppliers",
        "investors",
        "contracts",
        "hr",
      ]);
      toastSuccess(t("ui.theVoucherWasSavedAnd"));
    } catch {
      setErrorMsg(t("ui.anErrorOccurredWhileContacting"));
    } finally {
      setSubmitting(false);
      setImpactBusy(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    // One click, one transfer. Without this, a double click sent two requests:
    // the first moved the money and the second came back refused, which the
    // screen showed as «تعذر تنفيذ التحويل» — as if nothing had happened.
    if (!transferSave.begin()) return;
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/treasury/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: formCompanyId,
          voucherType: "TRANSFER",
          fromTreasuryId: trFromId,
          toTreasuryId: trToId,
          amount: Number(trAmount),
          transactionDate: trDate,
          description: trDescription,
        }),
      });
      let data = await res.json();
      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          setErrorMsg(data.error || t("ui.theOperationWasCancelled"));
          return;
        }
        const retry = await fetch("/api/treasury/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            companyId: formCompanyId,
            voucherType: "TRANSFER",
            fromTreasuryId: trFromId,
            toTreasuryId: trToId,
            amount: Number(trAmount),
            transactionDate: trDate,
            description: trDescription,
            ...acceptance,
          }),
        });
        data = await retry.json();
        if (!retry.ok) {
          setErrorMsg(data.error || t("ui.couldNotCarryOutThe"));
          return;
        }
      }
      if (!res.ok && !(res.status === 409 && isInsufficientFunds(data))) {
        setErrorMsg(data.error || t("ui.couldNotCarryOutThe"));
        return;
      }
      setTransferModal(false);
      await fetchData();
      notifyDataChanged(["treasury"]);
      toastSuccess(t("ui.theTransferWasCarriedOut"));
    } catch {
      setErrorMsg(t("ui.anErrorOccurredWhileContacting"));
    } finally {
      transferSave.end();
      setSubmitting(false);
    }
  };

  const handleAddTreasury = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/treasury", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId: formCompanyId || null,
          name: newTrName,
          code: newTrCode,
          type: newTrType,
          openingBalance: Number(newTrOpening || 0),
          allowNegative: newTrAllowNegative,
          isDefault: newTrIsDefault,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || t("ui.couldNotAddTheTreasury"));
        return;
      }
      setAddTreasuryModal(false);
      await fetchData();
      notifyDataChanged(["treasury"]);
      toastSuccess(t("ui.theTreasuryWasAdded"));
    } catch {
      setErrorMsg(t("ui.anErrorOccurredWhileContacting"));
    } finally {
      setSubmitting(false);
    }
  };

  // A refused delete stays on the page: reason, treasury name and count.
  const [deleteBlocked, setDeleteBlocked] = useState<{ name: string; message: string } | null>(null);
  const deletingTreasuryRef = useRef(false);

  const handleDeleteTreasury = async (treasuryId: string) => {
    // One delete, one request. The row button and the confirm dialog could both
    // fire, and the server saw two or three identical DELETEs for one click.
    if (deletingTreasuryRef.current) return;
    deletingTreasuryRef.current = true;
    // The row is looked up by the id the button was rendered with, and every
    // later step — the name in the question, the url, the banner — reads from
    // that same row. A delete that names one treasury and sends another's id is
    // how the default treasury was removed while an empty test treasury stayed:
    // the two must come from one object or not at all.
    const tr = treasuries.find((row) => row.id === treasuryId);
    if (!tr) return;
    const confirmed = await confirmAction({
      title: t("ui.deleteTheTreasury"),
      message: t("ui.areYouSureYouWant_9", { p1: tr.name }),
      confirmLabel: t("ui.delete"),
    });
    if (!confirmed) return;
    setDeleteBlocked(null);

    try {
      const res = await fetch(`/api/treasury/${treasuryId}?force=true`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // The refusal stays on the page, with the treasury's own name and the
        // server's count, instead of a toast that disappears before it is read.
        const refusal = String(data.error || t("ui.couldNotDeleteTheTreasury"));
        setDeleteBlocked({
          name: tr.name,
          message: typeof data.code === "string" && data.code ? `${refusal}\nكود الرفض: ${data.code}` : refusal,
        });
        toastError(data.error || t("ui.couldNotDeleteTheTreasury"));
        return;
      }
      setDeleteBlocked(null);
      if (selectedTreasuryId === tr.id) {
        setSelectedTreasuryId("");
      }
      await fetchData();
      notifyDataChanged(["treasury"]);
      toastSuccess(t("ui.theTreasuryWasDeleted"));
    } catch {
      toastError(t("ui.anErrorOccurredWhileContacting"));
    } finally {
      deletingTreasuryRef.current = false;
    }
  };

  const handleReverse = (tx: TreasuryTxItem) => {
    setReverseTx(tx);
    setReverseReason("");
    setReverseError("");
  };

  const submitReverseTx = async () => {
    if (!reverseTx) return;
    if (!reverseReason.trim()) {
      setReverseError(t("ui.theReversalReasonIsRequired"));
      return;
    }
    setReverseError("");
    try {
      const res = await fetch(`/api/treasury/transactions/${reverseTx.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reverse", reason: reverseReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setReverseError(data.error || t("ui.couldNotReverseTheVoucher"));
        return;
      }
      setReverseTx(null);
      // One refresh path: fetchData loads the treasuries and the ledger together
      // and drops a response that a newer request has already overtaken. The
      // second fetch that used to run here raced it and could land last with an
      // empty list, blanking the cards until a manual refresh.
      await fetchData();
      toastSuccess(t("ui.theVoucherWasReversed"));
    } catch {
      setReverseError(t("ui.anErrorOccurredWhileContacting"));
    }
  };

  const openEditTx = async (tx: TreasuryTxItem) => {
    // A new dialog is a new edit: the id from the previous one must not carry
    // over, or the server would treat this save as a repeat of that one.
    editRequestIdRef.current = null;
    setEditTx(tx);
    setEditAmount(String(tx.amount));
    setEditDate(formatEgyptDateISO(tx.transactionDate));
    setEditDesc(tx.description || "");
    setEditTreasuryId(tx.treasuryId);
    setEditReason("");
    setEditError("");
    setEditAudits([]);
    try { const r = await fetch("/api/treasury/transactions/" + tx.id); if (r.ok) { const d = await r.json(); setEditAudits(Array.isArray(d.audits) ? d.audits : []); } } catch { /* the audit list is context for the edit dialog, not something the save depends on */ }
  };

  const handleEditTx = async () => {
    if (!editTx) return;
    if (editingTx) return;
    if (!editReason.trim()) { setEditError(t("ui.theEditReasonIsRequired")); return; }
    setEditError("");
    setEditingTx(true);
    if (!editRequestIdRef.current) editRequestIdRef.current = globalThis.crypto.randomUUID();
    try {
      const res = await fetch(`/api/treasury/transactions/${editTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        // The id makes the request safe to repeat: the server ignores a second
        // edit carrying the same one.
        body: JSON.stringify({
          amount: Number(editAmount),
          transactionDate: editDate,
          description: editDesc,
          treasuryId: editTreasuryId,
          reason: editReason,
          clientRequestId: editRequestIdRef.current,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        // 502/503/504 mean the request reached the server and the answer did
        // not come back, which is not the same as a refusal: the edit may well
        // be applied. Say that instead of "failed", so nobody retries blind.
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          const message = t("ui.theEditWasSentAnd");
          setEditError(message);
          toastError(message);
          return;
        }
        // A refusal is never silent: it lands in the dialog and as a toast, so
        // a dialog that closes or a scroll position cannot hide it.
        const message = (data && typeof data.error === "string" && data.error) || t("ui.couldNotEditTheVoucher", { p1: res.status });
        setEditError(message);
        toastError(message);
        return;
      }
      setEditTx(null);
      // One refresh path: fetchData loads the treasuries and the ledger together
      // and drops a response that a newer request has already overtaken. The
      // second fetch that used to run here raced it and could land last with an
      // empty list, blanking the cards until a manual refresh.
      await fetchData();
      if (data?.id && data.id !== editTx.id && data.voucherNumber) {
        toastSuccess(t("ui.theOldVoucherWasReversed", { p1: data.voucherNumber }));
      } else {
        toastSuccess(t("ui.theVoucherWasEdited"));
      }
    } catch (error) {
      // A timeout or a dropped connection is not a refusal either.
      const maybeSaved =
        (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) ||
        (error instanceof TypeError);
      const message = maybeSaved
        ? t("ui.theEditWasSentAnd_2")
        : t("ui.anErrorOccurredWhileContacting_2");
      setEditError(message);
      toastError(message);
    } finally {
      setEditingTx(false);
    }
  };

  const handleDeleteTx = async (tx: TreasuryTxItem) => {
    setDeleteTx(tx);
    // A reversal whose original is already gone is deleted on its own and does
    // move the balance, so the dialog must not promise a zero-effect pair
    // delete. Ask the server before promising anything.
    try {
      const res = await fetch(`/api/treasury/transactions/${tx.id}`, { cache: "no-store" });
      if (res.ok) {
        const detail = await res.json();
        setDeleteTx((current) =>
          current && current.id === tx.id
            ? { ...current, reversalOriginalDeleted: detail.reversalOriginalDeleted === true }
            : current,
        );
      }
    } catch {
      // Keep the generic wording if the detail cannot be read.
    }
  };

  // The export walks every matching page: the table shows one page at a time,
  // but the file has to hold the whole filtered ledger.
  const getExport = useCallback(
    async () => {
      const collected: TreasuryTxItem[] = [];
      const batch = 500;
      for (let p = 1; ; p += 1) {
        const params = new URLSearchParams();
        if (linkCustomer) params.set("customer", linkCustomer);
        if (linkSupplier) params.set("supplier", linkSupplier);
        if (companyId) {
          params.set("companyId", companyId);
          params.set("beneficiaryOf", companyId);
        }
        if (selectedTreasuryId) params.set("treasuryId", selectedTreasuryId);
        if (voucherTypeFilter) params.set("voucherType", voucherTypeFilter);
        if (search.trim()) params.set("search", search.trim());
        if (fromDate) params.set("from", fromDate);
        if (toDate) params.set("to", toDate);
        if (includeDeleted) params.set("includeDeleted", "true");
        params.set("page", String(p));
        params.set("pageSize", String(batch));
        const res = await fetch(`/api/treasury/transactions?${params.toString()}`, { cache: "no-store" });
        if (!res.ok) break;
        const body = await res.json().catch(() => null);
        const rows = Array.isArray(body?.transactions) ? (body.transactions as TreasuryTxItem[]) : [];
        collected.push(...rows);
        const total = Number(body?.total ?? collected.length);
        if (rows.length === 0 || collected.length >= total) break;
      }
      return {
        headers: [
          t("treasury.voucherNumber"),
          t("treasury.date"),
          t("common.company"),
          t("treasury.type"),
          t("treasury.party"),
          t("treasury.description"),
          t("treasury.amount"),
          t("treasury.balanceAfter"),
        ],
        rows: collected.map((tx) => [
          tx.voucherNumber,
          formatEgyptDateISO(tx.transactionDate),
          tx.company?.nameAr || tx.company?.name || "",
          tx.direction === "IN" ? t("ui.in") : t("ui.out"),
          PARTY_LABELS(t)[tx.partyType] || tx.partyType,
          localizeJournalDescription(tx.description),
          String(tx.direction === "IN" ? tx.amount : -tx.amount),
          tx.balanceAfter !== null ? String(tx.balanceAfter) : "",
        ]),
      };
    },
    [t, linkCustomer, linkSupplier, companyId, selectedTreasuryId, voucherTypeFilter, search, fromDate, toDate, includeDeleted],
  );

  const amountNum = Number(formAmount || 0);
  const showNegativeWarning =
    voucherModal === "PAYMENT" &&
    selectedFormTreasury &&
    amountNum > 0 &&
    selectedFormTreasury.currentBalance < amountNum;

  const partyCards =
    voucherModal === "RECEIPT"
      ? [
        { value: "CUSTOMER", label: t("ui.customer"), hint: t("ui.aCollectionThatReducesThe"), icon: Users, tone: "emerald" },
        { value: "SUPPLIER", label: t("ui.supplier"), hint: t("ui.aCashRefundFromA"), icon: Truck, tone: "sky" },
        { value: "INVESTOR", label: t("ui.investor_2"), hint: t("ui.aDepositFundingFromAn"), icon: TrendingUp, tone: "amber" },
        { value: "MAINTENANCE_CONTRACT", label: t("ui.maintenanceContracts"), hint: t("ui.aCollectionFromAMaintenance"), icon: Wrench, tone: "sky" },
        { value: "RENTAL", label: t("ui.rentals"), hint: t("ui.aCollectionFromARental"), icon: Home, tone: "amber" },
        { value: "OTHER", label: t("ui.other"), hint: t("ui.otherIncomeOrParty"), icon: MoreHorizontal, tone: "slate" },
      ]
      : [
        { value: "SUPPLIER", label: t("ui.suppliers"), hint: t("ui.aPaymentToASupplier"), icon: Truck, tone: "sky" },
        { value: "CUSTOMER", label: t("ui.customers"), hint: t("ui.aRefundToACustomer"), icon: Users, tone: "emerald" },
        { value: "EMPLOYEE", label: t("ui.advancesAndSalaries"), hint: t("ui.salaryAdvance"), icon: Wallet, tone: "violet" },
        { value: "INVESTOR", label: t("ui.investors"), hint: t("ui.aPaymentToAnInvestor"), icon: TrendingUp, tone: "amber" },
        { value: "EXPENSE", label: t("ui.expenses"), hint: t("ui.recordedInExpenses"), icon: Receipt, tone: "rose" },
        { value: "OTHER", label: t("ui.other"), hint: t("ui.aGeneralPaymentFromThe"), icon: MoreHorizontal, tone: "slate" },
      ];

  const impactList = useMemo<string[]>(() => {
    if (!voucherModal) return [];
    const isReceipt = voucherModal === "RECEIPT";
    switch (formPartyType) {
      case "CUSTOMER":
        return isReceipt
          ? [
            t("ui.increasesTheBalanceOfThe"),
            t("ui.settlesTheCustomerSUnpaid"),
            t("ui.reducesTheCustomerSDebt"),
            t("ui.updatesTheCashFlowsThe"),
          ]
          : [
            t("ui.deductsTheAmountFromThe"),
            t("ui.increasesTheCustomerSBalance"),
            t("ui.updatesTheCashPositionThe"),
          ];
      case "SUPPLIER":
        return isReceipt
          ? [
            t("ui.increasesTheBalanceOfThe_2"),
            t("ui.addsACashReceiptMovement"),
            t("ui.updatesTheCashPositionThe_2"),
          ]
          : [
            t("ui.deductsTheAmountFromThe_2"),
            t("ui.createsASupplierPaymentRecord"),
            t("ui.updatesTheCashPositionThe_2"),
          ];
      case "EMPLOYEE":
        if (formEmployeePaymentKind === "ADVANCE") {
          return [
            t("ui.deductsTheAmountFromThe_3"),
            t("ui.recordsTheAdvanceDirectlyOn"),
            t("ui.theSameAdvanceThenAppears"),
          ];
        }
        return [
          t("ui.deductsTheAmountFromThe_4"),
          t("ui.itAppearsInTheTreasury"),
        ];
      case "INVESTOR":
        return isReceipt
          ? [
            t("ui.increasesTheBalanceOfThe_3"),
            t("ui.theMovementAppearsInThe"),
          ]
          : [
            t("ui.deductsTheAmountFromThe_5"),
            t("ui.theMovementAppearsInThe_2"),
          ];
      case "MAINTENANCE_CONTRACT":
      case "RENTAL":
        return [
          t("ui.increasesTheBalanceOfThe_4"),
          t("ui.increasesTheAmountCollectedOn"),
          t("ui.updatesTheCashPositionThe_3"),
        ];
      case "EXPENSE":
        return [
          t("ui.deductsTheAmountFromThe_6"),
          t("ui.createsAnExpenseRecordAutomatically"),
          t("ui.updatesTheIncomeStatementNet"),
        ];
      default:
        return [
          isReceipt
            ? t("ui.increasesTheBalanceOfThe_5")
            : t("ui.deductsTheAmountFromThe_7"),
          t("ui.updatesTheCashPositionIn"),
        ];
    }
  }, [voucherModal, formPartyType, formEmployeePaymentKind]);

  const partyToneClasses: Record<string, string> = {
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
    sky: "border-sky-200 bg-sky-50 text-sky-800",
    amber: "border-amber-200 bg-amber-50 text-amber-800",
    violet: "border-violet-200 bg-violet-50 text-violet-800",
    rose: "border-rose-200 bg-rose-50 text-rose-800",
    slate: "border-slate-200 bg-slate-50 text-slate-700",
  };

  const printTransaction = (tx: TreasuryTxItem) => {
    const label = locale === "en"
      ? tx.voucherType === "RECEIPT" ? "Cash receipt" : tx.voucherType === "PAYMENT" ? "Cash payment" : "Treasury transfer"
      : tx.voucherType === "RECEIPT" ? "إذن استلام نقدية" : tx.voucherType === "PAYMENT" ? "إذن صرف نقدية" : "إذن تحويل";
    const title = `${label} ${tx.voucherNumber ?? ""}`.trim();
    const rows = [
      [t("common.company"), tx.company?.nameAr || tx.company?.name || ""],
      [t("navigation.treasury"), tx.treasury?.name || ""],
      [t("common.date"), new Date(tx.transactionDate).toLocaleDateString("ar-EG-u-nu-latn", { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric" })],
      [t("treasury.party"), partyDisplayName(tx)],
      [t("treasury.amount"), moneyFormatter(tx.amount, locale)],
      [t("treasury.description"), tx.description || ""],
      [t("ui.recipientSignature"), ""],
      [t("ui.accountantSignature"), ""],
      [t("ui.managerSignature"), ""],
    ];
    void printHtmlDocument(buildPrintTable(title, [t("reports.item"), t("reports.value")], rows, locale), title)
      .catch(() => toastError(t("common.printFailed")));
  };

  return (
    <div className="space-y-6">
      {deleteBlocked && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">الخزينة «{deleteBlocked.name}» مش هتتحذف دلوقتي</p>
          <p className="mt-1 whitespace-pre-line">{deleteBlocked.message}</p>
          <button
            type="button"
            onClick={() => setDeleteBlocked(null)}
            className="mt-2 rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
          >
            {t("ui.got")}
          </button>
        </div>
      )}

      {voucherDeleteBlocked && (
        <div role="alert" className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">
            السند {voucherDeleteBlocked.name ? `«${voucherDeleteBlocked.name}»` : ""} مااتحذفش
          </p>
          <p className="mt-1 whitespace-pre-line">{voucherDeleteBlocked.message}</p>
          <button
            type="button"
            onClick={() => setVoucherDeleteBlocked(null)}
            className="mt-2 rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
          >
            {t("ui.got")}
          </button>
        </div>
      )}

      {/* Header */}
      <div className={`no-print flex flex-col gap-3 rounded-2xl border p-5 shadow-sm lg:flex-row lg:items-center lg:justify-between ${SECTION_THEME.cash.border} ${SECTION_THEME.cash.surface}`}>
        <div className="flex items-center gap-3">
          <SectionIcon section="cash" />
          <div>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t("treasury.title")}</h1>
            <p className="text-sm text-slate-600">{t("treasury.subtitle")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Momen asked for a statement per treasury: what came in, what went
              out, the transfers both ways and the balance after each movement. */}
          <IntentLink
            href="/treasury/statement"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-2xs transition hover:bg-slate-50"
          >
            <FileText className="h-4 w-4" />
            كشف حساب الخزينة
          </IntentLink>
          {canAdd && (
            <>
              <button
                type="button"
                onClick={openTransferModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-700"
              >
                <ArrowLeftRight className="h-4 w-4" />
                {t("treasury.transferVoucher")}
              </button>
              <button
                type="button"
                onClick={openAddTreasuryModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <Plus className="h-4 w-4" />
                {t("treasury.addTreasury")}
              </button>
            </>
          )}
          <TablePrintButton page="treasury" title={t("treasury.title")} filename="treasury" getRows={getExport} />
          <ExportButton filename="treasury-ledger" getExport={getExport} columnTypes={["text", "date", "text", "text", "text", "text", "number", "number"]} disabled={loading} />
          <RefreshButton onRefresh={refresh} refreshing={refreshing} />
        </div>
      </div>

      {/* Company Tabs */}
      {companies.length > 0 && (
        <CompanyTabs
          companies={companies}
          value={companyId}
          onChange={(val) => {
            setCompanyId(val);
            setSelectedTreasuryId("");
            setPage(1);
          }}
        />
      )}

      <p className="no-print text-[11px] text-slate-500">{t("ui.voucherNumberingRcvPayTrf")}</p>

      {/* KPI Cards */}
      <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalBalance")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{kpiText(totalBalance) ?? kpiSkeleton}</div>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("ui.openingBalance")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{kpiText(totalOpening) ?? kpiSkeleton}</div>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalIn")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{kpiText(summary.totalIn) ?? kpiSkeleton}</div>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalOut")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{kpiText(summary.totalOut) ?? kpiSkeleton}</div>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("ui.p1ExcludingTheOpeningBalance", { p1: t("treasury.netFlow") })}</div>
          <div className={`mt-1.5 text-xl font-bold sm:text-2xl ${summary.netFlow >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
            {kpiText(summary.netFlow) ?? kpiSkeleton}
          </div>
        </div>
      </div>

      {/* Treasuries Grid */}
      {treasuries.length > 0 && (
        <div className="no-print grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {treasuries.map((tr) => {
            const active = selectedTreasuryId === tr.id;
            return (
              <div
                key={tr.id}
                role="button"
                tabIndex={0}
                onClick={() => { setSelectedTreasuryId(active ? "" : tr.id); setPage(1); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedTreasuryId(active ? "" : tr.id);
                  }
                }}
                className={`cursor-pointer rounded-2xl border p-4 text-start transition shadow-sm ${active
                    ? "border-sky-500 bg-sky-50/60 ring-2 ring-sky-200"
                    : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Landmark className="h-4 w-4 shrink-0 text-sky-600" />
                    <bdi dir="auto" className="truncate font-bold text-slate-900">{tr.name}</bdi>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {tr.isDefault && (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                        {t("ui.default")}
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {TREASURY_TYPE_LABELS(t)[tr.type] || tr.type}
                    </span>
                    {canDelete && (
                      // A bare icon read as decoration, and the card it sits on
                      // is itself a button, so the press looked like it fell
                      // through to the card. It is a labelled action now, and it
                      // stops the card's own click on the way.
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          event.preventDefault();
                          void handleDeleteTreasury(tr.id);
                        }}
                        onKeyDown={(event) => event.stopPropagation()}
                        title={t("ui.deleteTheTreasuryP1", { p1: tr.name })}
                        aria-label={t("ui.deleteTheTreasuryP1", { p1: tr.name })}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t("ui.delete")}
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                  <span>{tr.company ? tr.company.nameAr || tr.company.name : t("ui.forAllCompanies_2")}</span>
                  <span>•</span>
                  <span dir="ltr">{tr.code}</span>
                </div>
                <div className={`mt-2.5 text-lg font-bold ${tr.currentBalance >= 0 ? "text-emerald-700" : "text-rose-600"}`}>
                  {moneyFormatter(tr.currentBalance, locale)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* A customer's or supplier's record links here with ?customer= / ?supplier=;
          the rows below are then already narrowed on the server, so say so and offer the way back. */}
      {(linkCustomer || linkSupplier) && (
        <div className="no-print flex flex-col gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-900 sm:flex-row sm:items-center sm:justify-between">
          <span>{linkSupplier ? t("ui.showingOneSupplierSMovements") : t("ui.showingOneCustomerSMovements")}</span>
          <button
            type="button"
            onClick={() => router.replace("/treasury")}
            className="self-start text-xs font-semibold text-sky-700 underline"
          >
            {t("ui.showAllTreasuryMovements")}
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="no-print flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <input
          type="text"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder={t("ui.searchByVoucherNumberDescription")}
          className="min-w-56 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
        />
        {/* A filtered ledger has to say how much it found. */}
        <span className="whitespace-nowrap text-xs font-medium text-slate-500">{t("ui.p1Results", { p1: totalRows })}</span>
        <select
          value={voucherTypeFilter}
          onChange={(e) => { setVoucherTypeFilter(e.target.value); setPage(1); }}
          className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm"
        >
          <option value="">{t("ui.allMovements")}</option>
          <option value="RECEIPT">{t("ui.receiptVouchers")}</option>
          <option value="PAYMENT">{t("ui.paymentVouchers")}</option>
          <option value="TRANSFER">{t("ui.transfers")}</option>
        </select>
        <DateField
          value={fromDate}
          onChange={(iso) => { setFromDate(iso); setPage(1); }}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
        />
        <DateField
          value={toDate}
          onChange={(iso) => { setToDate(iso); setPage(1); }}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
        />
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(e) => { setIncludeDeleted(e.target.checked); setPage(1); }}
            className="h-4 w-4 rounded border-slate-300"
          />
          {t("ui.showDeleted")}
        </label>
      </div>

      {/* Shared-treasury movements posted for the company in view. Their own
          block, deliberately outside the company's totals: the money moved from
          the shared treasury, so counting it here would overstate this company's
          cash. */}
      {beneficiary && beneficiary.rows.length > 0 && (
        <div className="rounded-2xl border border-violet-200 bg-violet-50/60 p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-violet-900">
                {t("ui.sharedTreasuryMovementOnBehalf", { p1: beneficiary.companyName ?? t("ui.company_3") })}
              </p>
              <p className="mt-0.5 text-xs text-violet-800">
                {t("ui.thisMoneyMovedFromThe")}
              </p>
            </div>
            <div className="flex shrink-0 gap-4 text-xs font-semibold text-violet-900">
              <span>{t("ui.inP1_2", { p1: moneyFormatter(beneficiary.totalIn, locale) })}</span>
              <span>{t("ui.outP1", { p1: moneyFormatter(beneficiary.totalOut, locale) })}</span>
            </div>
          </div>
          <div className="mt-3 divide-y divide-violet-100">
            {beneficiary.rows.slice(0, 8).map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center gap-2 py-1.5 text-xs text-violet-900"
              >
                <span className="font-mono font-semibold" dir="ltr">
                  {row.voucherNumber}
                </span>
                <span className="min-w-0 flex-1 truncate">{row.description}</span>
                <span className="text-[11px] text-violet-700">{row.treasuryName}</span>
                <span
                  className={`font-bold ${row.direction === "IN" ? "text-emerald-700" : "text-rose-700"}`}
                >
                  {signPrefixAr(row.amount, row.direction === "IN" ? "+" : "−")}
                  {moneyFormatter(row.amount, locale)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ledger Table */}
      <div className="no-print overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <>
            <ListSkeleton columns={8} />
            <SlowRequestHint />
          </>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : transactions.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">{t("treasury.noTransactions")}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <SortableTh label={t("treasury.voucherNumber")} field="voucherNumber" current={sort} className="px-4 py-3 text-start" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "voucherNumber", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <SortableTh label={t("treasury.date")} field="transactionDate" current={sort} dateFields={["transactionDate"]} className="px-4 py-3 text-start" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "transactionDate", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-start">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start">{t("ui.treasury")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.type")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.party")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.description")}</th>
                  <th className="px-4 py-3 text-start">{t("ui.status")}</th>
                  <SortableTh label={t("treasury.amount")} field="amount" current={sort} className="px-4 py-3 text-end" onNavigate={(query) => { const next = new URLSearchParams(query); setSort({ field: next.get("sort") ?? "amount", dir: next.get("dir") === "asc" ? "asc" : "desc" }); setPage(1); }} />
                  <th className="px-4 py-3 text-end">{t("treasury.balanceAfter")}</th>
                  <th className="px-4 py-3 text-center">{t("treasury.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => {
                  const partyName = partyDisplayName(tx);
                  return (
                    <tr
                      key={tx.id}
                      className={`${tx.isDeleted ? "bg-rose-50/40 text-slate-400" : "hover:bg-slate-50/70"}`}
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {/* The number is the way to the printed voucher. The
                              actions cell is the last column of a wide table and
                              its first control is the one the edge cuts off, so a
                              print control that lived only there was invisible to
                              the person reading the row. The number sits at the
                              start of the row and cannot be clipped. */}
                          <a href={`/print/voucher/${encodeURIComponent(tx.id)}?format=a4&lang=${locale === "en" ? "en" : "ar"}`}
                            target="_blank"
                            rel="noopener"
                            title={t("ui.printTheVoucher")}
                            aria-label={`${t("ui.printTheVoucher")} ${tx.voucherNumber}`}
                            className="inline-flex items-center gap-1 rounded px-1 py-0.5 underline decoration-dotted underline-offset-2 hover:bg-slate-100 hover:text-sky-700"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>{tx.voucherNumber}</span>
                          </a>
                          {tx.treasury?.companyId === null ? (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-sky-800">
                              {t("ui.sharedTreasury")}
                            </span>
                          ) : (
                            (tx.company?.nameAr || tx.company?.name) && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-sans text-[10px] font-medium text-slate-600">
                                {tx.company.nameAr || tx.company.name}
                              </span>
                            )
                          )}
                          {tx.beneficiaryCompany && (
                            <span className="rounded bg-violet-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-violet-800">
                              {t("ui.onBehalfOfP1", { p1: tx.beneficiaryCompany.nameAr || tx.beneficiaryCompany.name })}
                            </span>
                          )}
                          {tx.isDeleted && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                              {t("ui.deleted")}
                            </span>
                          )}
                          {tx.isReversed && !tx.isDeleted && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                              {tx.reversedByVoucherNumber ? t("ui.reversedByP1", { p1: tx.reversedByVoucherNumber }) : t("ui.reversed")}
                            </span>
                          )}
                          {tx.reversedTransactionId && !tx.isDeleted && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              {t("ui.reversalVoucher_2")}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {new Date(tx.transactionDate).toLocaleDateString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {tx.treasury?.companyId === null
                          ? tx.beneficiaryCompany
                            ? tx.beneficiaryCompany.nameAr || tx.beneficiaryCompany.name
                            : t("ui.group")
                          : tx.company?.nameAr || tx.company?.name}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{tx.treasury?.name}</td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${tx.direction === "IN"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-rose-100 text-rose-700"
                            }`}
                        >
                          {tx.voucherType === "TRANSFER"
                            ? t("ui.transfer")
                            : tx.direction === "IN"
                              ? t("ui.receipt")
                              : t("ui.payment")}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{partyName}</td>
                      <td className="max-w-xs truncate px-4 py-3 text-slate-600" title={tx.isDeleted ? tx.deleteReason || localizeJournalDescription(tx.description) : localizeJournalDescription(tx.description)}>
                        {tx.isDeleted ? t("ui.deletedP1", { p1: tx.deleteReason || localizeJournalDescription(tx.description) }) : localizeJournalDescription(tx.description)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {/* The state used to be hidden inside the description and
                            the type: a reversed voucher read like a live one. */}
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            tx.isDeleted
                              ? "bg-slate-200 text-slate-700"
                              : tx.reversedTransactionId
                                ? "bg-amber-100 text-amber-800"
                                : tx.isReversed
                                  ? "bg-orange-100 text-orange-800"
                                  : tx.status === "PENDING"
                                    ? "bg-sky-100 text-sky-800"
                                    : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {tx.isDeleted
                            ? t("ui.deleted")
                            : tx.reversedTransactionId
                              ? t("ui.reversal")
                              : tx.isReversed
                                ? t("ui.reversed")
                                : tx.status === "PENDING"
                                  ? t("ui.pending")
                                  : t("ui.live")}
                        </span>
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-end font-bold ${tx.direction === "IN" ? "text-emerald-700" : "text-rose-600"
                          }`}
                      >
                        {signPrefixAr(tx.amount, tx.direction === "IN" ? "+" : "−")}
                        {moneyFormatter(tx.amount, locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end font-medium text-slate-700">
                        {tx.balanceAfter !== null ? moneyFormatter(tx.balanceAfter, locale) : "—"}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {/* wrap, not nowrap: four controls in a fixed-width cell
                            overflowed and the first one was cut off by the table
                            edge, which is how the print button went unseen. */}
                        <div className="flex flex-wrap items-center justify-center gap-1">
                          {/* A plain link to the voucher's own page: the browser
                              opens it and the page prints itself. It carries its
                              own label, like every other row action: an icon on
                              its own read as decoration, and the voucher looked
                              like it had no print at all. */}
                          <a href={`/print/voucher/${encodeURIComponent(tx.id)}?format=a4&lang=${locale === "en" ? "en" : "ar"}`}
                            target="_blank"
                            rel="noopener"
                            title={t("treasury.print")}
                            aria-label={t("treasury.print")}
                            className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                          >
                            <Printer className="h-4 w-4" />
                            <span>{t("treasury.print")}</span>
                          </a>
                          {canEdit && tx.status === "POSTED" && !tx.isDeleted && !tx.isReversed && !tx.reversedTransactionId && tx.voucherType !== "TRANSFER" && (
                            <RowAction label={t("ui.editTheVoucher")} icon={<Pencil className="h-4 w-4" />} onClick={() => openEditTx(tx)} tone="primary" />
                          )}
                          {tx.reversedTransactionId && !tx.isDeleted && (
                            // A reversal is not deleted on its own: it goes with
                            // the voucher it reverses, so the pair stays whole.
                            <span className="whitespace-nowrap text-[11px] text-slate-500">{t("ui.aReversalGoesWithItsVoucher")}</span>
                          )}
                          {tx.voucherType === "TRANSFER" && !tx.isDeleted && !tx.isReversed && !tx.reversedTransactionId && (
                            // The server refuses to edit either leg of a transfer,
                            // so the button is not offered: the way to change a
                            // transfer is to reverse it and record a new one.
                            <span className="whitespace-nowrap text-[11px] text-slate-500">{t("ui.toChangeATransferReverse")}</span>
                          )}
                          {canAdd && tx.status === "POSTED" && !tx.isDeleted && !tx.isReversed && !tx.reversedTransactionId && (
                            <RowAction label={t("treasury.reverse")} icon={<RotateCcw className="h-4 w-4" />} onClick={() => handleReverse(tx)} tone="warning" />
                          )}
                          {/* A reversal voucher had no action at all: the pair it
                              belongs to was left in the box with no way to close
                              it from the screen. Deleting it deletes the pair. */}
                          {canDelete && !tx.isDeleted && (
                            <RowAction label={t("ui.deleteTheVoucher")} icon={<Trash2 className="h-4 w-4" />} onClick={() => handleDeleteTx(tx)} tone="danger" />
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
      </div>

      {!loading && !loadError && (
        <div className="no-print">
          <Pagination
            currentPage={page}
            totalPages={Math.max(1, Math.ceil(totalRows / pageSize))}
            onPageChange={setPage}
            totalItems={totalRows}
            pageSize={pageSize}
            showSummaryWhenSinglePage
          />
          <div className="mt-2 flex items-center justify-end gap-2 text-xs text-slate-500">
            <span>{t("ui.rowsPerPage")}</span>
            <select
              value={pageSize}
              onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}
              className="w-20 rounded-lg border border-slate-300 px-2 py-1"
            >
              {[25, 50, 100].map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {/* Receipt / Payment Modal */}
      {voucherModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={voucherModal === "RECEIPT" ? t("treasury.receiptVoucher") : t("treasury.paymentVoucher")}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">
                {voucherModal === "RECEIPT" ? t("treasury.receiptVoucher") : t("treasury.paymentVoucher")}
              </h2>
              <button type="button" onClick={() => setVoucherModal(null)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>
            )}

            <form onSubmit={handleVoucherSubmit} noValidate className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="company_3-2" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.company_3")}</label>
                  <select id="company_3-2"
                    value={formCompanyId}
                    onChange={(e) => {
                      const cid = e.target.value;
                      setFormCompanyId(cid);
                      const def = pickDefaultTreasuryForCompany(cid);
                      setFormTreasuryId(def?.id || "");
                      setFormCustomerId("");
                      setFormSupplierId("");
                      setFormEmployeeId("");
                      setFormInvestorId("");
                      setFormContractId("");
                      setFormExpenseCategoryId("");
                    }}
                    required
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.nameAr || c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.treasury")}</label>
                  <SearchableSelect
                    value={formTreasuryId}
                    onChange={setFormTreasuryId}
                    options={formCompanyTreasuries.map((tr) => ({
                      value: tr.id,
                      label: t("ui.p1P2P3_2", { p1: tr.name, p2: tr.companyId === null ? t("ui.forAllCompanies") : "", p3: moneyFormatter(tr.currentBalance, locale) }),
                    }))}
                    placeholder={t("ui.chooseTheTreasury")}
                    searchPlaceholder={t("ui.searchForATreasury")}
                    required
                  />
                </div>
              </div>

              {selectedFormTreasury && (
                <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {t("treasury.currentBalance")}:{" "}
                  <span className="font-bold text-slate-900">
                    {moneyFormatter(selectedFormTreasury.currentBalance, locale)}
                  </span>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.partyType")}</label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {partyCards.map((card) => {
                    const Icon = card.icon;
                    const active = formPartyType === card.value;
                    return (
                      <button
                        key={card.value}
                        type="button"
                        onClick={() => selectParty(card.value)}
                        className={`rounded-xl border p-2.5 text-start transition ${active
                            ? `${partyToneClasses[card.tone]} ring-2 ring-current/20`
                            : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                          }`}
                      >
                        <Icon className="mb-1 h-4 w-4" />
                        <span className="block text-xs font-semibold">{card.label}</span>
                        <span className="mt-0.5 block text-[10px] leading-tight opacity-70">{card.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {formPartyType === "CUSTOMER" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.customer_2")}</label>
                  <SelectWithAdd
                    value={formCustomerId}
                    onChange={(val) => {
                      setFormCustomerId(val);
                      markPartyLoading("CUSTOMER", val);
                    }}
                    options={customers.map((c) => ({ value: c.id, label: c.name }))}
                    placeholder={t("ui.chooseTheCustomer")}
                    required
                    quickAddTitle={t("ui.addANewCustomer")}
                    quickAddFields={[
                      { key: "companyId", label: t("ui.company_3"), type: "hidden" },
                      { key: "name", label: t("ui.customerName"), required: true, colSpan: 2 },
                      { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx", colSpan: 1 },
                      {
                        key: "customerType",
                        label: t("ui.customerType"),
                        type: "select",
                        options: [
                          { value: "INDIVIDUAL", label: t("ui.individual") },
                          { value: "COMPANY", label: t("ui.company") },
                        ],
                        colSpan: 1,
                      },
                      { key: "address", label: t("ui.address"), colSpan: 2 },
                    ]}
                    quickAddDefaults={{ companyId: formCompanyId, customerType: "INDIVIDUAL" }}
                    quickAddEndpoint="/api/customers"
                    notifyEntities={["customers"]}
                    onQuickAddSuccess={(item) => {
                      setCustomers((prev) => (prev.some((c) => c.id === item.id) ? prev : [item, ...prev]));
                      setFormCustomerId(item.id);
                      toastSuccess(t("ui.theCustomerWasAddedAnd"));
                    }}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    {voucherModal === "RECEIPT"
                      ? t("ui.theAmountWillBeDeducted")
                      : t("ui.theAmountWillBeRefunded")}
                  </p>
                </div>
              )}

              {formPartyType === "SUPPLIER" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.supplier_2")}</label>
                  <SelectWithAdd
                    value={formSupplierId}
                    onChange={(val) => {
                      setFormSupplierId(val);
                      markPartyLoading("SUPPLIER", val);
                    }}
                    options={formSuppliers.map((s) => ({ value: s.id, label: s.name }))}
                    placeholder={t("ui.chooseTheSupplier")}
                    required
                    quickAddTitle={t("ui.addANewSupplier")}
                    quickAddFields={[
                      { key: "companyId", label: t("ui.company_3"), type: "hidden" },
                      { key: "name", label: t("ui.supplierName"), required: true, colSpan: 2 },
                      { key: "contactName", label: t("ui.contactPerson"), colSpan: 1 },
                      { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx", colSpan: 1 },
                      { key: "address", label: t("ui.address"), colSpan: 2 },
                    ]}
                    quickAddDefaults={{ companyId: formCompanyId }}
                    quickAddEndpoint="/api/suppliers"
                    notifyEntities={["suppliers"]}
                    onQuickAddSuccess={(item) => {
                      setSuppliers((prev) =>
                        prev.some((s) => s.id === item.id)
                          ? prev
                          : [{ id: item.id, name: item.name, companyId: item.companyId || formCompanyId }, ...prev],
                      );
                      setFormSupplierId(item.id);
                      toastSuccess(t("ui.theSupplierWasAddedAnd"));
                    }}
                  />
                  {formSuppliers.length === 0 && (
                    <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800">
                      {t("ui.thisCompanyHasNoSuppliers")}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-500">
                    {voucherModal === "RECEIPT"
                      ? t("ui.theCashReceiptFromThe")
                      : t("ui.thePaymentWillBeRecorded")}
                  </p>
                </div>
              )}

              {formPartyType === "EMPLOYEE" && (
                <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/50 p-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.employee")}</label>
                    <SelectWithAdd
                      value={formEmployeeId}
                      onChange={(value) => {
                        setFormEmployeeId(value);
                        setFormAmount("");
                        markPartyLoading("EMPLOYEE", value);
                      }}
                      options={partyOptions.employees.map((employee) => ({
                        value: employee.id,
                        label: employeeOptionLabel(employee),
                      }))}
                      placeholder={t("ui.chooseTheEmployee_2")}
                      required
                      quickAddTitle={t("ui.addANewEmployee")}
                      quickAddFields={[
                        { key: "companyId", label: t("ui.company_3"), type: "hidden" },
                        { key: "code", label: t("ui.employeeCode"), required: true, placeholder: "EMP-001", colSpan: 1 },
                        { key: "hireDate", label: t("ui.hireDate"), type: "date", required: true, colSpan: 1 },
                        { key: "fullName", label: t("ui.fullNameEnglish"), required: true, colSpan: 1 },
                        { key: "fullNameAr", label: t("ui.nameInArabic"), colSpan: 1 },
                        { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx", colSpan: 1 },
                        { key: "baseSalary", label: t("ui.basicSalary"), type: "number", placeholder: "0", colSpan: 1 },
                      ]}
                      quickAddDefaults={{
                        companyId: formCompanyId,
                        hireDate: formatEgyptDateISO(new Date()),
                      }}
                      quickAddEndpoint="/api/hr/employees"
                      notifyEntities={["hr"]}
                      onQuickAddSuccess={(item) => {
                        const newEmp = {
                          id: item.id,
                          code: item.code || "",
                          fullName: item.fullName || item.name || "",
                          fullNameAr: item.fullNameAr ?? null,
                          companyId: item.companyId || formCompanyId,
                          status: item.status || "ACTIVE",
                        };
                        setPartyOptions((prev) => ({
                          ...prev,
                          employees: prev.employees.some((e) => e.id === newEmp.id)
                            ? prev.employees
                            : [newEmp, ...prev.employees],
                        }));
                        setFormEmployeeId(newEmp.id);
                        setFormAmount("");
                        toastSuccess(t("ui.theEmployeeWasAddedAnd"));
                      }}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.paymentType")}</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(["SALARY", "ADVANCE"] as const).map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          onClick={() => {
                            setFormEmployeePaymentKind(kind);
                            setFormAmount("");
                          }}
                          className={`rounded-xl border px-2 py-1.5 text-xs font-semibold ${formEmployeePaymentKind === kind
                              ? "border-violet-300 bg-violet-100 text-violet-800"
                              : "border-slate-200 bg-white text-slate-600"
                            }`}
                        >
                          {EMPLOYEE_PAYMENT_KIND_LABELS(t)[kind]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {formEmployeePaymentKind === "SALARY" && (
                    <p className="text-[11px] leading-relaxed text-slate-600">
                      {t("ui.recordsASalaryPaymentAnd")}
                    </p>
                  )}

                  {formEmployeePaymentKind === "ADVANCE" && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="deductionMonthFromTheSalary" className="mb-1 block text-[11px] font-semibold text-slate-600">{t("ui.deductionMonthFromTheSalary")}</label>
                          <select id="deductionMonthFromTheSalary"
                            value={formDeductMonth}
                            onChange={(e) => setFormDeductMonth(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          >
                            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                              <option key={m} value={String(m)}>
                                {t("ui.monthP1", { p1: m })}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deductionYear_2" className="mb-1 block text-[11px] font-semibold text-slate-600">{t("ui.deductionYear_2")}</label>
                          <input id="deductionYear_2"
                            type="number"
                            min={2000}
                            max={2100}
                            value={formDeductYear}
                            onChange={(e) => setFormDeductYear(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-600">
                        {t("ui.theAdvanceIsCreatedAnd")}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {formPartyType === "INVESTOR" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.investor")}</label>
                  <SelectWithAdd
                    value={formInvestorId}
                    onChange={(val) => {
                      setFormInvestorId(val);
                      markPartyLoading("INVESTOR", val);
                    }}
                    options={partyOptions.investors.map((investor) => ({
                      value: investor.id,
                      label: investor.name,
                    }))}
                    placeholder={t("ui.chooseTheInvestor")}
                    required
                    quickAddTitle={t("ui.addANewInvestor")}
                    quickAddFields={[
                      { key: "companyId", label: t("ui.company_3"), type: "hidden" },
                      { key: "name", label: t("ui.investorName"), required: true, colSpan: 2 },
                      { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx", colSpan: 1 },
                      { key: "investedAmount", label: t("ui.investmentAmount"), type: "number", placeholder: "0", colSpan: 1 },
                      { key: "monthlyProfit", label: t("ui.monthlyProfit"), type: "number", placeholder: "0", colSpan: 1 },
                    ]}
                    quickAddDefaults={{ companyId: formCompanyId }}
                    quickAddEndpoint="/api/investors"
                    onQuickAddSuccess={(item) => {
                      const newInv = {
                        id: item.id,
                        name: item.name,
                        companyId: item.companyId || formCompanyId,
                      };
                      setPartyOptions((prev) => ({
                        ...prev,
                        investors: prev.investors.some((i) => i.id === newInv.id)
                          ? prev.investors
                          : [newInv, ...prev.investors],
                      }));
                      setFormInvestorId(newInv.id);
                      toastSuccess(t("ui.theInvestorWasAddedAnd"));
                    }}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    {voucherModal === "RECEIPT"
                      ? t("ui.theReceiptIsLinkedTo")
                      : t("ui.thePaymentIsLinkedTo")}
                  </p>
                </div>
              )}

              {formPartyType === "MAINTENANCE_CONTRACT" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.maintenanceContract_2")}</label>
                  <SelectWithAdd
                    value={formContractId}
                    onChange={selectContract}
                    options={maintenanceContracts.map((contract) => ({
                      value: contract.id,
                      label: contractOptionLabel(contract),
                    }))}
                    placeholder={t("ui.chooseTheContract")}
                    required
                    quickAddTitle={t("ui.addANewMaintenanceContract")}
                    quickAddFields={[
                      {
                        key: "customerId",
                        label: t("ui.customer_2"),
                        type: "select",
                        required: true,
                        options: customers.map((c) => ({ value: c.id, label: c.name })),
                        colSpan: 2,
                      },
                      {
                        key: "contractType",
                        label: t("ui.contractType"),
                        type: "select",
                        required: true,
                        options: [
                          { value: "MAINTENANCE_ONLY", label: t("contracts.maintenanceOnly") },
                          { value: "MAINTENANCE_ONLY", label: t("ui.maintenanceOnly") },
                          { value: "MAINTENANCE_AND_PARTS", label: t("ui.maintenanceAndSpareParts") },
                          { value: "MAINTENANCE_AND_PRINTING", label: t("ui.maintenanceAndPrinting") },
                          { value: "VISIT", label: t("ui.visit") },
                          { value: "WARRANTY", label: t("ui.warranty") },
                        ],
                        colSpan: 1,
                      },
                      {
                        key: "billingCycle",
                        label: t("ui.billingCycle"),
                        type: "select",
                        required: true,
                        options: [
                          { value: "MONTHLY", label: t("ui.monthly") },
                          { value: "QUARTERLY", label: t("ui.quarterly") },
                          { value: "HALF_YEARLY", label: t("ui.halfYearly") },
                          { value: "YEARLY", label: t("ui.yearly") },
                        ],
                        colSpan: 1,
                      },
                      { key: "startDate", label: t("ui.startDate"), type: "date", required: true, colSpan: 1 },
                      { key: "endDate", label: t("ui.endDate"), type: "date", required: true, colSpan: 1 },
                      { key: "value", label: t("ui.contractValue"), type: "number", required: true, placeholder: "0", colSpan: 1 },
                      { key: "notes", label: t("ui.notes"), colSpan: 1 },
                    ]}
                    quickAddDefaults={{
                      contractType: "MAINTENANCE_ONLY",
                      billingCycle: "MONTHLY",
                      startDate: formatEgyptDateISO(new Date()),
                      endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().slice(0, 10),
                      value: "0",
                    }}
                    quickAddEndpoint="/api/contracts"
                    notifyEntities={["contracts"]}
                    onQuickAddSuccess={(item) => {
                      setPartyOptions((prev) => ({
                        ...prev,
                        contracts: prev.contracts.some((c) => c.id === item.id) ? prev.contracts : [item, ...prev.contracts],
                      }));
                      setFormContractId(item.id);
                      const remaining = Math.max(Number(item.value ?? 0) - Number(item.amountPaid ?? 0), 0);
                      setFormAmount(String(remaining));
                      toastSuccess(t("ui.theMaintenanceContractWasAdded"));
                    }}
                  />
                  {selectedContract && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {t("ui.contractTotalP1RemainingP2", { p1: moneyFormatter(selectedContract.value, locale), p2: moneyFormatter(contractRemaining, locale) })}
                    </p>
                  )}
                </div>
              )}

              {formPartyType === "RENTAL" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.rentalContract_2")}</label>
                  <SelectWithAdd
                    value={formContractId}
                    onChange={selectContract}
                    options={rentalContracts.map((contract) => ({
                      value: contract.id,
                      label: contractOptionLabel(contract),
                    }))}
                    placeholder={t("ui.chooseTheContract")}
                    required
                    quickAddTitle={t("ui.addANewRentalContract")}
                    quickAddFields={[
                      { key: "contractType", label: t("ui.contractType"), type: "hidden" },
                      {
                        key: "customerId",
                        label: t("ui.customer_2"),
                        type: "select",
                        required: true,
                        options: customers.map((c) => ({ value: c.id, label: c.name })),
                        colSpan: 2,
                      },
                      {
                        key: "billingCycle",
                        label: t("ui.billingCycle"),
                        type: "select",
                        required: true,
                        options: [
                          { value: "MONTHLY", label: t("ui.monthly") },
                          { value: "QUARTERLY", label: t("ui.quarterly") },
                          { value: "HALF_YEARLY", label: t("ui.halfYearly") },
                          { value: "YEARLY", label: t("ui.yearly") },
                        ],
                        colSpan: 1,
                      },
                      { key: "value", label: t("ui.contractValue"), type: "number", required: true, placeholder: "0", colSpan: 1 },
                      { key: "startDate", label: t("ui.startDate"), type: "date", required: true, colSpan: 1 },
                      { key: "endDate", label: t("ui.endDate"), type: "date", required: true, colSpan: 1 },
                      { key: "notes", label: t("ui.notes"), colSpan: 2 },
                    ]}
                    quickAddDefaults={{
                      contractType: "RENTAL",
                      billingCycle: "MONTHLY",
                      startDate: formatEgyptDateISO(new Date()),
                      endDate: new Date(new Date().setFullYear(new Date().getFullYear() + 1)).toISOString().slice(0, 10),
                      value: "0",
                    }}
                    quickAddEndpoint="/api/contracts"
                    notifyEntities={["contracts"]}
                    onQuickAddSuccess={(item) => {
                      setPartyOptions((prev) => ({
                        ...prev,
                        contracts: prev.contracts.some((c) => c.id === item.id) ? prev.contracts : [item, ...prev.contracts],
                      }));
                      setFormContractId(item.id);
                      const remaining = Math.max(Number(item.value ?? 0) - Number(item.amountPaid ?? 0), 0);
                      setFormAmount(String(remaining));
                      toastSuccess(t("ui.theRentalContractWasAdded"));
                    }}
                  />
                  {selectedContract && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      {t("ui.contractTotalP1RemainingP2", { p1: moneyFormatter(selectedContract.value, locale), p2: moneyFormatter(contractRemaining, locale) })}
                    </p>
                  )}
                </div>
              )}

              {formPartyType === "EXPENSE" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.expenseCategory")}</label>
                  <SelectWithAdd
                    value={formExpenseCategoryId}
                    onChange={setFormExpenseCategoryId}
                    options={formExpenseCategories.map((cat) => ({ value: cat.id, label: cat.name }))}
                    placeholder={t("ui.generalTreasuryExpenses")}
                    quickAddTitle={t("ui.addANewExpenseCategory")}
                    quickAddFields={[
                      { key: "companyId", label: t("ui.company_3"), type: "hidden" },
                      { key: "name", label: t("ui.expenseCategoryName"), required: true, colSpan: 2 },
                    ]}
                    quickAddDefaults={{ companyId: formCompanyId }}
                    quickAddEndpoint="/api/expense-categories"
                    notifyEntities={["expenses"]}
                    onQuickAddSuccess={(item) => {
                      setExpenseCategories((prev) =>
                        prev.some((c) => c.id === item.id)
                          ? prev
                          : [{ id: item.id, name: item.name, companyId: item.companyId || formCompanyId }, ...prev],
                      );
                      setFormExpenseCategoryId(item.id);
                      toastSuccess(t("ui.theExpenseCategoryWasAdded"));
                    }}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">{t("ui.theExpenseIsRecordedAutomatically")}</p>
                </div>
              )}

              {formPartyType === "OTHER" && (
                <p className="rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
                  {t("ui.aGeneralMovementWithNo")}
                </p>
              )}

              {currentPartyBalanceKey && (isPartyBalanceLoading || activePartyBalance) && (
                <div
                  className={`rounded-xl border p-3 text-xs transition ${activePartyBalance?.standing === "RECEIVABLE"
                      ? "border-amber-200 bg-amber-50/80 text-amber-950"
                      : activePartyBalance?.standing === "PAYABLE"
                        ? "border-sky-200 bg-sky-50/80 text-sky-950"
                        : activePartyBalance?.standing === "SETTLED"
                          ? "border-emerald-200 bg-emerald-50/80 text-emerald-950"
                          : "border-slate-200 bg-slate-50 text-slate-800"
                    }`}
                >
                  {isPartyBalanceLoading ? (
                    <div className="flex items-center gap-2 py-1 text-slate-600">
                      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-400 border-t-transparent" />
                      <span>{t("ui.checkingTheAccountPositionAnd")}</span>
                    </div>
                  ) : activePartyBalance ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {activePartyBalance.standing === "SETTLED" ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                          ) : (
                            <Wallet className="h-4 w-4 shrink-0 opacity-80" />
                          )}
                          <div>
                            <span className="me-1.5 inline-block rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-bold">
                              {activePartyBalance.standing === "RECEIVABLE"
                                ? t("ui.heOwesTheCompany")
                                : activePartyBalance.standing === "PAYABLE"
                                  ? t("ui.theCompanyOwesHim")
                                  : activePartyBalance.standing === "SETTLED"
                                    ? t("ui.balancedAccount")
                                    : t("ui.accountSummary")}
                            </span>
                            <span className="font-bold">{activePartyBalance.headline}</span>
                          </div>
                        </div>
                        {activePartyBalance.suggestedAmount &&
                          activePartyBalance.suggestedAmount > 0 && (
                            <button
                              type="button"
                              onClick={() => setFormAmount(String(activePartyBalance.suggestedAmount))}
                              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 shadow-sm ring-1 ring-slate-300/70 transition hover:bg-slate-100"
                            >
                              <Sparkles className="h-3 w-3 text-sky-600" />
                              {activePartyBalance.suggestedLabel || t("ui.fillInTheAmount")} (
                              {moneyFormatter(activePartyBalance.suggestedAmount, locale)})
                            </button>
                          )}
                      </div>

                      {activePartyBalance.subheadline && (
                        <p className="text-[11px] opacity-85">{activePartyBalance.subheadline}</p>
                      )}

                      {activePartyBalance.metrics.length > 0 && (
                        <div className="grid grid-cols-2 gap-2 pt-0.5 sm:grid-cols-3 lg:grid-cols-4">
                          {activePartyBalance.metrics.map((metric) => (
                            <div
                              key={metric.label}
                              className="rounded-lg bg-white/75 px-2.5 py-1.5 ring-1 ring-black/5"
                            >
                              <div className="text-[10px] text-slate-500">{metric.label}</div>
                              <div
                                className={`mt-0.5 text-[11px] font-bold ${metric.tone === "warning"
                                    ? "text-amber-700"
                                    : metric.tone === "positive"
                                      ? "text-emerald-700"
                                      : metric.tone === "info"
                                        ? "text-sky-700"
                                        : metric.tone === "negative"
                                          ? "text-rose-700"
                                          : "text-slate-900"
                                  }`}
                              >
                                {metric.value}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : null}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="amount-2" className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.amount")}</label>
                  <input id="amount-2"
                    type="number"
                    step="0.01"
                    min="0.01"
                    max={
                      selectedContract &&
                        (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL")
                        ? contractRemaining || undefined
                        : undefined
                    }
                    required
                    value={formAmount}
                    onChange={(e) => setFormAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                  {selectedContract &&
                    (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        {t("ui.maximumP1", { p1: moneyFormatter(contractRemaining, locale) })}
                      </p>
                    )}
                </div>
                <div>
                  <label htmlFor="date" className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.date")}</label>
                  <DateField id="date"
                    required
                    value={formDate}
                    onChange={(iso) => setFormDate(iso)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {formPartyType === "INVESTOR" && activePartyBalance?.monthly && (
                <InvestorMonthNotice
                  monthly={activePartyBalance.monthly}
                  amount={formAmount}
                  voucherType={voucherModal}
                />
              )}

              {showNegativeWarning && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t("treasury.negativeWarning")}</span>
                </div>
              )}

              <div>
                <label htmlFor="description" className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.description")}</label>
                <input id="description"
                  type="text"
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder={t("ui.enterTheMovementDescription")}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              {impactList.length > 0 && (
                <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
                  <div className="mb-1 font-bold text-sky-950">{t("ui.whatThisVoucherWillAffect")}</div>
                  <ul className="list-disc space-y-1 ps-4 text-[11px] leading-relaxed">
                    {impactList.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVoucherModal(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                  {t("ui.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`rounded-xl px-5 py-2 text-sm font-semibold text-white shadow-sm ${voucherModal === "RECEIPT"
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-rose-600 hover:bg-rose-700"
                    }`}
                >
                  {submitting ? t("ui.savingAndPosting") : t("ui.confirmAndPost")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Transfer Modal */}
      {transferModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("treasury.transferVoucher")}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{t("treasury.transferVoucher")}</h2>
              <button type="button" onClick={() => setTransferModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            {errorMsg && <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>}
            <form noValidate onSubmit={handleTransferSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="company_3-3" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.company_3")}</label>
                <select id="company_3-3"
                  value={formCompanyId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setFormCompanyId(cid);
                    const compTr = allTreasuries.filter(
                      (tr) => tr.companyId === cid || tr.companyId === null,
                    );
                    setTrFromId(compTr[0]?.id || "");
                    setTrToId(compTr[1]?.id || "");
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.fromTreasury")}</label>
                <SearchableSelect
                  value={trFromId}
                  onChange={setTrFromId}
                  options={formCompanyTreasuries.map((tr) => ({
                    value: tr.id,
                    label: t("ui.p1P2P3_2", { p1: tr.name, p2: tr.companyId === null ? t("ui.forAllCompanies") : "", p3: moneyFormatter(tr.currentBalance, locale) }),
                  }))}
                  placeholder={t("ui.chooseTheTreasury")}
                  searchPlaceholder={t("ui.searchForATreasury")}
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.toTreasury")}</label>
                <SearchableSelect
                  value={trToId}
                  onChange={setTrToId}
                  options={formCompanyTreasuries
                    .filter((tr) => tr.id !== trFromId)
                    .map((tr) => ({
                      value: tr.id,
                      label: t("ui.p1P2P3_2", { p1: tr.name, p2: tr.companyId === null ? t("ui.forAllCompanies") : "", p3: moneyFormatter(tr.currentBalance, locale) }),
                    }))}
                  placeholder={t("ui.chooseTheTreasury")}
                  searchPlaceholder={t("ui.searchForATreasury")}
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="amount" className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.amount")}</label>
                  <input id="amount"
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={trAmount}
                    onChange={(e) => setTrAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="date-2" className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.date")}</label>
                  <DateField id="date-2"
                    required
                    value={trDate}
                    onChange={(iso) => setTrDate(iso)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="description-2" className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.description")}</label>
                <input id="description-2"
                  type="text"
                  value={trDescription}
                  onChange={(e) => setTrDescription(e.target.value)}
                  placeholder={t("ui.cashTransfer")}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTransferModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  {t("ui.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  {submitting ? t("ui.transferring") : t("ui.carryOutTheTransfer")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Treasury Modal */}
      {addTreasuryModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("treasury.addTreasury")}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{t("treasury.addTreasury")}</h2>
              <button type="button" onClick={() => setAddTreasuryModal(false)} className="text-slate-400 hover:text-slate-600">
                <X className="h-5 w-5" />
              </button>
            </div>
            {errorMsg && <div className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{errorMsg}</div>}
            <form noValidate onSubmit={handleAddTreasury} className="space-y-3.5">
              <div>
                <label htmlFor="company_3" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.company_3")}</label>
                <select id="company_3"
                  value={formCompanyId}
                  onChange={(e) => setFormCompanyId(e.target.value)}
                  required={!isGroupManager}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {isGroupManager && <option value="">{t("ui.mainTreasuryForAllCompanies")}</option>}
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="treasuryName" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.treasuryName")}</label>
                <input id="treasuryName"
                  type="text"
                  required
                  value={newTrName}
                  onChange={(e) => setNewTrName(e.target.value)}
                  placeholder={t("ui.exampleBranchTreasuryNbeBank")}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="codeOptional" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.codeOptional")}</label>
                  <input id="codeOptional"
                    type="text"
                    value={newTrCode}
                    onChange={(e) => setNewTrCode(e.target.value)}
                    placeholder="BANK-01"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="type" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.type")}</label>
                  <select id="type"
                    value={newTrType}
                    onChange={(e) => setNewTrType(e.target.value as "CASH" | "BANK" | "CUSTODY")}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="CASH">{t("ui.cashTreasury")}</option>
                    <option value="BANK">{t("ui.bankAccount")}</option>
                    <option value="CUSTODY">{t("ui.custody")}</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="openingBalance" className="mb-1 block text-xs font-semibold text-slate-600">{t("ui.openingBalance")}</label>
                <input id="openingBalance"
                  type="number"
                  step="0.01"
                  value={newTrOpening}
                  onChange={(e) => setNewTrOpening(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex items-center gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newTrAllowNegative}
                    onChange={(e) => setNewTrAllowNegative(e.target.checked)}
                  />
                  {t("ui.allowANegativeBalanceFlexible")}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newTrIsDefault}
                    onChange={(e) => setNewTrIsDefault(e.target.checked)}
                  />
                  {t("ui.defaultForTheCompany")}
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddTreasuryModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  {t("ui.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  {submitting ? t("ui.saving") : t("ui.add")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editTx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("ui.editVoucherP1", { p1: editTx.voucherNumber })}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">{t("ui.editVoucherP1", { p1: editTx.voucherNumber })}</h2>
              <div className="flex items-center gap-2">
                {/* The voucher is printable from its own screen too, not only
                    from the row: editing it is when a person is holding it. */}
                <a href={`/print/voucher/${encodeURIComponent(editTx.id)}?format=a4&lang=${locale === "en" ? "en" : "ar"}`}
                  target="_blank"
                  rel="noopener"
                  title={t("ui.printTheVoucher")}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  <Printer className="h-4 w-4" />
                  <span>{t("ui.printTheVoucher")}</span>
                </a>
                <button type="button" onClick={() => setEditTx(null)} className="text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
              </div>
            </div>
            <div className="space-y-3">
              <div><label htmlFor="edit-voucher-amount" className="text-xs font-medium text-slate-600">{t("ui.amount")}</label><input id="edit-voucher-amount" type="number" value={editAmount} onChange={(e) => setEditAmount(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
              <div><label htmlFor="edit-voucher-date" className="text-xs font-medium text-slate-600">{t("ui.date")}</label><DateField id="edit-voucher-date" value={editDate} onChange={(iso) => setEditDate(iso)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-600">{t("ui.treasury")}</label><select value={editTreasuryId} onChange={(e) => setEditTreasuryId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">{treasuries.map(tr => <option key={tr.id} value={tr.id}>{tr.name}</option>)}</select></div>
              <div><label className="text-xs font-medium text-slate-600">{t("ui.description")}</label><input value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-600">{t("ui.reasonForTheEditRequired")}</label><textarea value={editReason} onChange={(e) => setEditReason(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" rows={2} /></div>
              {editError && (
                <div role="alert" className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100">
                  {editError}
                </div>
              )}
              <div className="flex gap-2 justify-end"><button type="button" onClick={() => setEditTx(null)} className="rounded-xl border px-4 py-2 text-sm">{t("ui.cancel")}</button>{!editTx.isDeleted && !editTx.reversedTransactionId && !editTx.isReversed && canEdit && editTx.status === "POSTED" ? (
                <button
                  type="button"
                  onClick={handleEditTx}
                  disabled={editingTx}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60"
                >
                  {editingTx ? t("ui.saving_2") : t("ui.saveTheEdit")}
                </button>
              ) : null}</div>
              <div className="border-t pt-3">
                <div className="text-sm font-semibold text-slate-800 mb-2">{t("ui.editHistory")}</div>
                {editAudits.length === 0 ? <div className="text-xs text-slate-500">{t("ui.noPreviousEdits")}</div> : (
                  <div className="space-y-2 max-h-48 overflow-auto">{editAudits.map((a) => (
                    <div key={a.id} className="rounded-lg bg-slate-50 p-2 text-xs">
                      <div className="font-semibold">{a.action} - {new Date(a.createdAt).toLocaleString("ar-EG-u-nu-latn")}</div>
                      <div>{t("ui.byP1P2", { p1: a.actorName || a.actorId, p2: a.reason ? t("ui.reason") + a.reason : "" })}</div>
                      <div className="text-slate-500 break-all">{t("ui.beforeP1", { p1: JSON.stringify(a.oldValues || {}) })}</div>
                      <div className="text-slate-500 break-all">{t("ui.afterP1", { p1: JSON.stringify(a.newValues || {}) })}</div>
                    </div>
                  ))}</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {reverseTx && (
        <div role="dialog" aria-modal="true" aria-label={t("ui.confirmReversingVoucherP1", { p1: reverseTx.voucherNumber })} className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{t("ui.confirmReversingVoucherP1", { p1: reverseTx.voucherNumber })}</h2>
              <button type="button" onClick={() => setReverseTx(null)} className="text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
            </div>
            <p className="text-sm text-slate-600">
              {t("ui.aReversalVoucherWillBe", { p1: reverseTx.voucherType === "TRANSFER" ? t("ui.andBothSidesOfThe") : "" })}
            </p>
            {reverseError && <div className="rounded-xl bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{reverseError}</div>}
            <div>
              <label htmlFor="reverse-reason" className="mb-1 block text-xs font-semibold text-slate-700">{t("ui.reasonForTheReversalRequired")}</label>
              <textarea
                id="reverse-reason"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                rows={3}
                placeholder={t("ui.writeTheReasonForReversing")}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReverseTx(null)} className="rounded-xl border px-4 py-2 text-sm">{t("ui.cancel")}</button>
              <button type="button" onClick={submitReverseTx} className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700">{t("ui.confirmTheReversal")}</button>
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
          pendingVoucherRef.current = null;
          setImpactPreview(null);
          setImpactError(null);
        }}
        onConfirm={() => {
          const payload = pendingVoucherRef.current;
          if (payload) void submitVoucherPayload(payload);
        }}
      />

      <VoucherDeleteDialog
        voucher={
          deleteTx
            ? {
                ...deleteTx,
                amount: deleteTx.amount,
                treasuryName: deleteTx.treasury?.name ?? null,
                direction: deleteTx.direction,
              }
            : null
        }
        onClose={() => setDeleteTx(null)}
        onRefused={(message, voucher) => {
          setVoucherDeleteBlocked({ name: voucher.voucherNumber || "", message });
          toastError(message);
        }}
        onDeleted={async () => {
          setVoucherDeleteBlocked(null);
          setDeleteTx(null);
          // One refresh path: fetchData loads the treasuries and the ledger
          // together and drops a response that a newer request has overtaken.
          await fetchData();
          toastSuccess(t("ui.theVoucherWasDeleted"));
        }}
      />

    </div>
  );
}

