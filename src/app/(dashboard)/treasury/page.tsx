"use client";

import { apiErrorMessage } from "@/lib/api-client";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";
import { formatEgyptDateISO } from "@/lib/datetime";

import { localizeJournalDescription } from "@/lib/journal-description";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import IntentLink from "@/components/IntentLink";
import { useI18n } from "@/i18n/context";
import { formatNumberByLocale } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";
import CompanyTabs, { type CompanyTabOption } from "@/components/CompanyTabs";
import RefreshButton from "@/components/RefreshButton";
import ExportButton from "@/components/ExportButton";
import SelectWithAdd from "@/components/SelectWithAdd";
import SearchableSelect from "@/components/SearchableSelect";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { treasuryMoneyFormatter as moneyFormatter } from "@/components/reports/format";
import { pickDefaultCompanyId } from "@/lib/default-company";
import type { PartyBalanceSummary } from "@/lib/treasury-party-balance";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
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
} from "lucide-react";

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
  "MAINTENANCE",
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "VISIT",
  "WARRANTY",
]);

const PARTY_LABELS: Record<string, string> = {
  CUSTOMER: "عميل",
  SUPPLIER: "مورد",
  EXPENSE: "مصروف",
  ENGINEER: "مهندس",
  EMPLOYEE: "موظف",
  INVESTOR: "مستثمر",
  MAINTENANCE_CONTRACT: "عقد صيانة",
  RENTAL: "عقد إيجار",
  SETTLEMENT: "تسوية",
  WORKSHOP: "ورشة",
  OTHER: "أخرى",
};

const EMPLOYEE_PAYMENT_KIND_LABELS: Record<string, string> = {
  SALARY: "راتب",
  ADVANCE: "سلفة",
  LOAN: "قرض",
};

const TREASURY_TYPE_LABELS: Record<string, string> = {
  CASH: "نقدية",
  BANK: "حساب بنكي",
  CUSTODY: "عهدة",
};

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
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteError, setDeleteError] = useState("");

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
  }, [companyId, selectedTreasuryId, voucherTypeFilter, search, fromDate, toDate, includeDeleted]);

  const searchParams = useSearchParams();
  const router = useRouter();
  const linkCustomer = searchParams.get("customer") ?? "";
  const linkSupplier = searchParams.get("supplier") ?? "";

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
    `${contract.contractNumber} - ${contract.customer?.name || "بدون عميل"} (${contract.contractType})`;

  const partyDisplayName = (tx: TreasuryTxItem) => {
    if (tx.employee) {
      const base = tx.employee.fullNameAr || tx.employee.fullName;
      const kind = tx.employeePaymentKind ? ` - ${EMPLOYEE_PAYMENT_KIND_LABELS[tx.employeePaymentKind]}` : "";
      return `${base}${kind}`;
    }
    if (tx.investor) return tx.investor.name;
    if (tx.contract) return `عقد ${tx.contract.contractNumber}`;
    return (
      tx.customer?.name ||
      tx.supplier?.name ||
      tx.expenseCategory?.name ||
      PARTY_LABELS[tx.partyType] ||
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
    e.preventDefault();
    if (!voucherModal || submitting) return;
    setErrorMsg("");

    if (!formCompanyId) {
      setErrorMsg("اختر الشركة أولاً");
      return;
    }
    if (!formTreasuryId) {
      setErrorMsg("اختر الخزينة أولاً");
      return;
    }
    if (!Number.isFinite(Number(formAmount)) || Number(formAmount) <= 0) {
      setErrorMsg("المبلغ يجب أن يكون رقماً أكبر من صفر");
      return;
    }
    if (!formDate) {
      setErrorMsg("اختر تاريخ الحركة أولاً");
      return;
    }
    if (!formDescription.trim()) {
      setErrorMsg("البيان / الوصف مطلوب");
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
        `رصيد الخزينة (${formatNumberByLocale(Number(selectedTr.currentBalance), locale)} ج.م) لا يكفي، وهذه الخزينة لا تسمح بالسحب على المكشوف`,
      );
      return;
    }
    if (formPartyType === "CUSTOMER" && !formCustomerId) {
      setErrorMsg("اختر العميل أولاً");
      return;
    }
    if (formPartyType === "SUPPLIER" && !formSupplierId) {
      setErrorMsg("اختر المورد أولاً");
      return;
    }
    if (formPartyType === "EMPLOYEE" && !formEmployeeId) {
      setErrorMsg("اختر الموظف أولاً");
      return;
    }
    if (
      formPartyType === "EMPLOYEE" &&
      (!Number.isFinite(Number(formAmount)) || Number(formAmount) <= 0)
    ) {
      setErrorMsg("أدخل مبلغاً صحيحاً أكبر من صفر");
      return;
    }
    if (formPartyType === "INVESTOR" && !formInvestorId) {
      setErrorMsg("اختر المستثمر أولاً");
      return;
    }
    if (
      (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") &&
      !formContractId
    ) {
      setErrorMsg("اختر العقد أولاً");
      return;
    }
    if (
      selectedContract &&
      (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") &&
      Number(formAmount) > contractRemaining
    ) {
      setErrorMsg("المبلغ أكبر من المتبقي على العقد");
      return;
    }

    if (!voucherRequestIdRef.current) {
      voucherRequestIdRef.current = globalThis.crypto.randomUUID();
    }

    setSubmitting(true);
    try {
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
      let res = await fetch("/api/treasury/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      let data = await res.json();
      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          setErrorMsg(data.error || "تم إلغاء العملية");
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
          title: "تنبيه — يرجى التأكيد",
          message: data.error || "هل تريد المتابعة؟",
          confirmLabel: "تأكيد والمتابعة",
        });
        if (!ok) {
          setErrorMsg(data.error || "تم إلغاء العملية");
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
        setErrorMsg(data.error || "تعذر حفظ الإذن");
        return;
      }
      voucherRequestIdRef.current = null;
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
      toastSuccess("تم حفظ وترحيل الإذن بنجاح");
    } catch {
      setErrorMsg("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
          setErrorMsg(data.error || "تم إلغاء العملية");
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
          setErrorMsg(data.error || "تعذر تنفيذ التحويل");
          return;
        }
      }
      if (!res.ok && !(res.status === 409 && isInsufficientFunds(data))) {
        setErrorMsg(data.error || "تعذر تنفيذ التحويل");
        return;
      }
      setTransferModal(false);
      await fetchData();
      notifyDataChanged(["treasury"]);
      toastSuccess("تم تنفيذ التحويل بنجاح");
    } catch {
      setErrorMsg("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddTreasury = async (e: React.FormEvent) => {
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
        setErrorMsg(data.error || "تعذر إضافة الخزينة");
        return;
      }
      setAddTreasuryModal(false);
      await fetchData();
      notifyDataChanged(["treasury"]);
      toastSuccess("تمت إضافة الخزينة بنجاح");
    } catch {
      setErrorMsg("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteTreasury = async (tr: TreasuryItem) => {
    const txCount = tr._count?.transactions ?? 0;
    // The server refuses to delete a treasury that still has live vouchers, so
    // the dialog must not promise to delete it "with its movements": that asked
    // for something the system never does, and the refusal arrived as a toast
    // that was easy to miss.
    if (txCount > 0) {
      await confirmAction({
        title: "الخزينة فيها حركات — مش هتتحذف دلوقتي",
        message: `الخزينة "${tr.name}" فيها ${txCount} حركة سارية. النظام ما بيحذفش خزينة فيها حركات: اعكس السندات أو احذفها الأول من حركات الخزينة، وبعدها احذف الخزينة.`,
        confirmLabel: "تمام",
        cancelLabel: "تمام",
      });
      return;
    }

    const confirmed = await confirmAction({
      title: "حذف الخزينة",
      message: `هل أنت متأكد من حذف الخزينة "${tr.name}"؟`,
      confirmLabel: "حذف",
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/treasury/${tr.id}?force=true`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(data.error || "تعذر حذف الخزينة");
        return;
      }
      if (selectedTreasuryId === tr.id) {
        setSelectedTreasuryId("");
      }
      await fetchData();
      notifyDataChanged(["treasury"]);
      toastSuccess("تم حذف الخزينة بنجاح");
    } catch {
      toastError("حدث خطأ أثناء الاتصال بالخادم");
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
      setReverseError("سبب العكس مطلوب");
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
        setReverseError(data.error || "تعذر عكس السند");
        return;
      }
      setReverseTx(null);
      // One refresh path: fetchData loads the treasuries and the ledger together
      // and drops a response that a newer request has already overtaken. The
      // second fetch that used to run here raced it and could land last with an
      // empty list, blanking the cards until a manual refresh.
      await fetchData();
      toastSuccess("تم عكس السند بنجاح");
    } catch {
      setReverseError("حدث خطأ أثناء الاتصال بالخادم");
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
    try { const r = await fetch("/api/treasury/transactions/" + tx.id); if (r.ok) { const d = await r.json(); setEditAudits(Array.isArray(d.audits) ? d.audits : []); } } catch { }
  };

  const handleEditTx = async () => {
    if (!editTx) return;
    if (editingTx) return;
    if (!editReason.trim()) { setEditError("سبب التعديل مطلوب"); return; }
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
          const message = "تم إرسال التعديل والسيرفر ما ردّش في الوقت — التعديل ممكن يكون اتحفظ فعلاً. أعد تحميل الصفحة للتحقق قبل ما تعيد المحاولة.";
          setEditError(message);
          toastError(message);
          return;
        }
        // A refusal is never silent: it lands in the dialog and as a toast, so
        // a dialog that closes or a scroll position cannot hide it.
        const message = (data && typeof data.error === "string" && data.error) || `تعذر تعديل السند (${res.status})`;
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
        toastSuccess(`تم عكس السند القديم وإنشاء السند ${data.voucherNumber} بنجاح`);
      } else {
        toastSuccess("تم تعديل السند بنجاح");
      }
    } catch (error) {
      // A timeout or a dropped connection is not a refusal either.
      const maybeSaved =
        (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) ||
        (error instanceof TypeError);
      const message = maybeSaved
        ? "تم إرسال التعديل والسيرفر ما ردّش — التعديل ممكن يكون اتحفظ فعلاً. أعد تحميل الصفحة للتحقق قبل ما تعيد المحاولة."
        : "حدث خطأ أثناء الاتصال بالخادم أثناء تعديل السند";
      setEditError(message);
      toastError(message);
    } finally {
      setEditingTx(false);
    }
  };

  const handleDeleteTx = async (tx: TreasuryTxItem) => {
    setDeleteTx(tx);
    setDeleteReason("");
    setDeleteError("");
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

  const submitDeleteTx = async (reasonFromDialog?: string) => {
    if (!deleteTx) return;
    const reason = (reasonFromDialog ?? deleteReason).trim();
    if (reason.length < 3) {
      setDeleteError("سبب الحذف مطلوب");
      return;
    }
    setDeleteError("");
    try {
      const res = await fetch(`/api/treasury/transactions/${deleteTx.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const message = data?.error || "تعذر حذف السند لأن الخادم لم يعطِ نتيجة واضحة. حدّث القائمة وتأكد من حالة السند قبل إعادة المحاولة.";
        const hint = typeof data?.hintAr === "string" ? data.hintAr : "";
        const reference = typeof data?.requestId === "string" ? `رقم المتابعة: ${data.requestId}` : "";
        setDeleteError([message, hint, reference].filter(Boolean).join(" "));
        return;
      }
      setDeleteTx(null);
      // One refresh path: fetchData loads the treasuries and the ledger together
      // and drops a response that a newer request has already overtaken. The
      // second fetch that used to run here raced it and could land last with an
      // empty list, blanking the cards until a manual refresh.
      await fetchData();
      toastSuccess("تم حذف السند بنجاح");
    } catch {
      setDeleteError("انقطع الاتصال أثناء حذف السند، فممكن تكون العملية تمت. حدّث قائمة الخزينة وتأكد من حالة السند قبل إعادة المحاولة.");
    }
  };

  const getExport = useCallback(
    () => ({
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
      rows: transactions.map((tx) => [
        tx.voucherNumber,
        formatEgyptDateISO(tx.transactionDate),
        tx.company?.nameAr || tx.company?.name || "",
        tx.direction === "IN" ? "وارد" : "صادر",
        PARTY_LABELS[tx.partyType] || tx.partyType,
        localizeJournalDescription(tx.description),
        String(tx.direction === "IN" ? tx.amount : -tx.amount),
        tx.balanceAfter !== null ? String(tx.balanceAfter) : "",
      ]),
    }),
    [transactions, t],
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
        { value: "CUSTOMER", label: "عميل", hint: "تحصيل يخصم المديونية", icon: Users, tone: "emerald" },
        { value: "SUPPLIER", label: "مورد", hint: "استرداد نقدية من مورد", icon: Truck, tone: "sky" },
        { value: "INVESTOR", label: "مستثمر", hint: "إيداع / تمويل من مستثمر", icon: TrendingUp, tone: "amber" },
        { value: "MAINTENANCE_CONTRACT", label: "عقود صيانة", hint: "تحصيل من عقد صيانة", icon: Wrench, tone: "sky" },
        { value: "RENTAL", label: "إيجارات", hint: "تحصيل من عقد إيجار", icon: Home, tone: "amber" },
        { value: "OTHER", label: "أخرى", hint: "إيراد أو جهة أخرى", icon: MoreHorizontal, tone: "slate" },
      ]
      : [
        { value: "SUPPLIER", label: "موردون", hint: "دفعة لمورد", icon: Truck, tone: "sky" },
        { value: "CUSTOMER", label: "عملاء", hint: "رد مبلغ لعميل", icon: Users, tone: "emerald" },
        { value: "EMPLOYEE", label: "سلف ورواتب", hint: "راتب / سلفة", icon: Wallet, tone: "violet" },
        { value: "INVESTOR", label: "مستثمرون", hint: "صرف للمستثمر", icon: TrendingUp, tone: "amber" },
        { value: "EXPENSE", label: "مصروفات", hint: "يُسجل في المصروفات", icon: Receipt, tone: "rose" },
        { value: "OTHER", label: "أخرى", hint: "صرف عام من الخزينة", icon: MoreHorizontal, tone: "slate" },
      ];

  const impactList = useMemo<string[]>(() => {
    if (!voucherModal) return [];
    const isReceipt = voucherModal === "RECEIPT";
    switch (formPartyType) {
      case "CUSTOMER":
        return isReceipt
          ? [
            "زيادة رصيد الخزينة المختارة وتسجيل إذن استلام (RCV) في دفتر الخزينة.",
            "سداد فواتير البيع الآجلة غير المسددة للعميل داخل الشركة المختارة (الأقدم أولاً).",
            "تخفيض مديونية العميل وإضافة الدفعة في كشف حساب العميل ورابط الكشف العام.",
            "تحديث التدفقات النقدية وتقارير الشركة المالية وتقارير النقدية.",
          ]
          : [
            "خصم المبلغ من رصيد الخزينة المختارة وتسجيل إذن صرف (PAY) في دفتر الخزينة.",
            "زيادة رصيد/مديونية العميل داخل الشركة وتسجيل الحركة في كشف حساب العميل.",
            "تحديث الموقف النقدي والتقارير المالية للشركة المختارة وتقرير النقدية.",
          ];
      case "SUPPLIER":
        return isReceipt
          ? [
            "زيادة رصيد الخزينة المختارة وتسجيل إذن استلام (RCV) من المورد.",
            "إضافة حركة استلام نقدية في كشف حساب المورد وتعديل رصيده المستحق.",
            "تحديث الموقف النقدي والتقارير المالية للشركة وتقرير النقدية.",
          ]
          : [
            "خصم المبلغ من رصيد الخزينة المختارة وتسجيل إذن صرف (PAY) للمورد.",
            "إنشاء سجل سداد مورد ينعكس تلقائياً في أرصدة الموردين وكشف حساب المورد.",
            "تحديث الموقف النقدي والتقارير المالية للشركة وتقرير النقدية.",
          ];
      case "EMPLOYEE":
        if (formEmployeePaymentKind === "ADVANCE") {
          return [
            "خصم المبلغ من الخزينة المختارة وتسجيل إذن صرف (PAY) — يُسمح بالرصيد السالب.",
            "تسجيل السلفة مباشرة على الموظف كسلفة مصروفة ونشطة دون الحاجة لأي موافقة.",
            "ظهور نفس السلفة تلقائياً في صفحة الرواتب للخصم في شهر الاستحقاق وفي التقارير.",
          ];
        }
        return [
          "خصم المبلغ من الخزينة المختارة وتسجيل إذن صرف راتب (PAY) للموظف.",
          "الظهور في سجل الخزينة والموقف النقدي بالتقرير المالي للشركة.",
        ];
      case "INVESTOR":
        return isReceipt
          ? [
            "زيادة رصيد الخزينة المختارة وتسجيل إذن استلام (RCV) مرتبط بالمستثمر.",
            "ظهور الحركة في تفاصيل المستثمر بصفحة المستثمرين والتقرير المالي للشركة.",
          ]
          : [
            "خصم المبلغ من الخزينة المختارة وتسجيل إذن صرف (PAY) مرتبط بالمستثمر.",
            "ظهور الحركة في تفاصيل المستثمر بصفحة المستثمرين والموقف النقدي للشركة.",
          ];
      case "MAINTENANCE_CONTRACT":
      case "RENTAL":
        return [
          "زيادة رصيد الخزينة المختارة وتسجيل إذن استلام (RCV) مرتبط بالعقد.",
          "زيادة المبلغ المحصّل من العقد وتحديث المتبقي في العقود وتقرير العقود.",
          "تحديث الموقف النقدي والتقرير المالي للشركة وتقرير النقدية.",
        ];
      case "EXPENSE":
        return [
          "خصم المبلغ من الخزينة المختارة وتسجيل إذن صرف (PAY).",
          "إنشاء سجل مصروف تلقائياً في وحدة المصروفات بالفئة المختارة.",
          "تحديث قائمة الدخل (صافي الربح) والموقف النقدي والتقارير المالية للشركة.",
        ];
      default:
        return [
          isReceipt
            ? "زيادة رصيد الخزينة المختارة وتسجيل إذن استلام عام (RCV)."
            : "خصم المبلغ من الخزينة المختارة وتسجيل إذن صرف عام (PAY).",
          "تحديث الموقف النقدي بالتقرير المالي للشركة وتقرير النقدية.",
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
      [t("common.date"), new Date(tx.transactionDate).toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric" })],
      [t("treasury.party"), partyDisplayName(tx)],
      [t("treasury.amount"), moneyFormatter(tx.amount, locale)],
      [t("treasury.description"), tx.description || ""],
      ["توقيع المستلم", ""],
      ["توقيع المحاسب", ""],
      ["توقيع المدير", ""],
    ];
    void printHtmlDocument(buildPrintTable(title, [t("reports.item"), t("reports.value")], rows, locale), title)
      .catch(() => toastError(t("common.printFailed")));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{t("treasury.title")}</h1>
          <p className="text-sm text-slate-500">{t("treasury.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canAdd && (
            <>
              <IntentLink
                href="/treasury/receipt"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 shadow-2xs transition hover:bg-emerald-100"
              >
                <ArrowDownLeft className="h-4 w-4" />
                استلام نقدية
              </IntentLink>
              <IntentLink
                href="/treasury/payment"
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 shadow-2xs transition hover:bg-rose-100"
              >
                <ArrowUpRight className="h-4 w-4" />
                صرف نقدية
              </IntentLink>
              <button
                type="button"
                onClick={() => openVoucherModal("RECEIPT")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
              >
                <ArrowDownLeft className="h-4 w-4" />
                {t("treasury.receiptVoucher")}
              </button>
              <button
                type="button"
                onClick={() => openVoucherModal("PAYMENT")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-700"
              >
                <ArrowUpRight className="h-4 w-4" />
                {t("treasury.paymentVoucher")}
              </button>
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
          }}
        />
      )}

      <p className="no-print text-[11px] text-slate-500">ترقيم السندات (RCV / PAY / TRF) مستقل لكل شركة، لذلك قد يتكرر نفس الرقم في شركتين مختلفتين. أما سندات الخزينة المشتركة فليها سلسلة المجموعة لوحدها (RCV-MAIN / PAY-MAIN / TRF-MAIN)، فمستحيل تتلخبط مع سند شركة.</p>

      {/* KPI Cards */}
      <div className="no-print grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="rounded-2xl border border-slate-200 bg-sky-50 p-4 text-sky-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalBalance")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{loading ? <span className="inline-block h-6 w-24 animate-pulse rounded bg-white/70 align-middle" /> : moneyFormatter(totalBalance, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-violet-50 p-4 text-violet-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">الرصيد الافتتاحي</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{loading ? <span className="inline-block h-6 w-24 animate-pulse rounded bg-white/70 align-middle" /> : moneyFormatter(totalOpening, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-emerald-50 p-4 text-emerald-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalIn")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{loading ? <span className="inline-block h-6 w-24 animate-pulse rounded bg-white/70 align-middle" /> : loadError ? "—" : moneyFormatter(summary.totalIn, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-rose-50 p-4 text-rose-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.totalOut")}</div>
          <div className="mt-1.5 text-xl font-bold sm:text-2xl">{loading ? <span className="inline-block h-6 w-24 animate-pulse rounded bg-white/70 align-middle" /> : loadError ? "—" : moneyFormatter(summary.totalOut, locale)}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-slate-800 shadow-sm">
          <div className="text-xs font-medium opacity-80">{t("treasury.netFlow")} (بدون الرصيد الافتتاحي)</div>
          <div className={`mt-1.5 text-xl font-bold sm:text-2xl ${summary.netFlow >= 0 ? "text-emerald-700" : "text-rose-700"}`}>
            {loading ? <span className="inline-block h-6 w-24 animate-pulse rounded bg-white/70 align-middle" /> : loadError ? "—" : moneyFormatter(summary.netFlow, locale)}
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
                onClick={() => setSelectedTreasuryId(active ? "" : tr.id)}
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
                        افتراضية
                      </span>
                    )}
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                      {TREASURY_TYPE_LABELS[tr.type] || tr.type}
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
                          void handleDeleteTreasury(tr);
                        }}
                        onKeyDown={(event) => event.stopPropagation()}
                        title={`حذف الخزينة ${tr.name}`}
                        aria-label={`حذف الخزينة ${tr.name}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-600 transition hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        حذف
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                  <span>{tr.company ? tr.company.nameAr || tr.company.name : "لكل الشركات"}</span>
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
          <span>{linkSupplier ? "معروض: حركات مورد واحد فقط" : "معروض: حركات عميل واحد فقط"}</span>
          <button
            type="button"
            onClick={() => router.replace("/treasury")}
            className="self-start text-xs font-semibold text-sky-700 underline"
          >
            عرض كل حركات الخزينة
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="no-print flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث برقم الإذن، البيان، العميل أو المورد..."
          className="min-w-56 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-sky-500 focus:outline-none"
        />
        <select
          value={voucherTypeFilter}
          onChange={(e) => setVoucherTypeFilter(e.target.value)}
          className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm"
        >
          <option value="">كل الحركات</option>
          <option value="RECEIPT">أذون استلام</option>
          <option value="PAYMENT">أذون صرف</option>
          <option value="TRANSFER">تحويلات</option>
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm"
        />
        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(e) => setIncludeDeleted(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          عرض المحذوفة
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
                حركة الخزينة المشتركة لمصلحة {beneficiary.companyName ?? "الشركة"}
              </p>
              <p className="mt-0.5 text-xs text-violet-800">
                الفلوس دي اتحركت من الخزينة المشتركة، مش من خزينة الشركة — عشان كده مش محسوبة في أرصدتها.
              </p>
            </div>
            <div className="flex shrink-0 gap-4 text-xs font-semibold text-violet-900">
              <span>وارد {moneyFormatter(beneficiary.totalIn, locale)}</span>
              <span>صادر {moneyFormatter(beneficiary.totalOut, locale)}</span>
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
                  {row.direction === "IN" ? "+" : "−"}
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
                  <th className="px-4 py-3 text-start">{t("treasury.voucherNumber")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.date")}</th>
                  <th className="px-4 py-3 text-start">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start">الخزينة</th>
                  <th className="px-4 py-3 text-start">{t("treasury.type")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.party")}</th>
                  <th className="px-4 py-3 text-start">{t("treasury.description")}</th>
                  <th className="px-4 py-3 text-end">{t("treasury.amount")}</th>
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
                          <span>{tx.voucherNumber}</span>
                          {tx.treasury?.companyId === null ? (
                            <span className="rounded bg-sky-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-sky-800">
                              خزينة مشتركة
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
                              لصالح {tx.beneficiaryCompany.nameAr || tx.beneficiaryCompany.name}
                            </span>
                          )}
                          {tx.isDeleted && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                              محذوف
                            </span>
                          )}
                          {tx.isReversed && !tx.isDeleted && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                              {tx.reversedByVoucherNumber ? `معكوس بـ ${tx.reversedByVoucherNumber}` : "معكوس"}
                            </span>
                          )}
                          {tx.reversedTransactionId && !tx.isDeleted && (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              سند عكسي
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {new Date(tx.transactionDate).toLocaleDateString(locale === "ar" ? "ar-EG" : "en-US")}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {tx.treasury?.companyId === null
                          ? tx.beneficiaryCompany
                            ? tx.beneficiaryCompany.nameAr || tx.beneficiaryCompany.name
                            : "المجموعة"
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
                            ? "تحويل"
                            : tx.direction === "IN"
                              ? "استلام"
                              : "صرف"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-700">{partyName}</td>
                      <td className="max-w-xs truncate px-4 py-3 text-slate-600" title={tx.isDeleted ? tx.deleteReason || localizeJournalDescription(tx.description) : localizeJournalDescription(tx.description)}>
                        {tx.isDeleted ? `محذوف: ${tx.deleteReason || localizeJournalDescription(tx.description)}` : localizeJournalDescription(tx.description)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-end font-bold ${tx.direction === "IN" ? "text-emerald-700" : "text-rose-600"
                          }`}
                      >
                        {tx.direction === "IN" ? "+" : "-"}
                        {moneyFormatter(tx.amount, locale)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-end font-medium text-slate-700">
                        {tx.balanceAfter !== null ? moneyFormatter(tx.balanceAfter, locale) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-center">
                        <div className="inline-flex items-center gap-1">
                          <RowAction label={t("treasury.print")} icon={<Printer className="h-4 w-4" />} onClick={() => printTransaction(tx)} />
                          {canEdit && tx.status === "POSTED" && !tx.isDeleted && !tx.isReversed && !tx.reversedTransactionId && tx.voucherType !== "TRANSFER" && (
                            <RowAction label={"تعديل السند"} icon={<Pencil className="h-4 w-4" />} onClick={() => openEditTx(tx)} tone="primary" />
                          )}
                          {tx.voucherType === "TRANSFER" && !tx.isDeleted && !tx.isReversed && !tx.reversedTransactionId && (
                            // The server refuses to edit either leg of a transfer,
                            // so the button is not offered: the way to change a
                            // transfer is to reverse it and record a new one.
                            <span className="whitespace-nowrap text-[11px] text-slate-500">لتغيير التحويل: اعكسه ثم سجّل تحويلاً جديداً</span>
                          )}
                          {canAdd && tx.status === "POSTED" && !tx.isDeleted && !tx.isReversed && !tx.reversedTransactionId && (
                            <RowAction label={t("treasury.reverse")} icon={<RotateCcw className="h-4 w-4" />} onClick={() => handleReverse(tx)} tone="warning" />
                          )}
                          {canDelete && !tx.isDeleted && (
                            <RowAction label={"حذف السند"} icon={<Trash2 className="h-4 w-4" />} onClick={() => handleDeleteTx(tx)} tone="danger" />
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
                  <label className="mb-1 block text-xs font-semibold text-slate-600">الشركة</label>
                  <select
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
                  <label className="mb-1 block text-xs font-semibold text-slate-600">الخزينة</label>
                  <SearchableSelect
                    value={formTreasuryId}
                    onChange={setFormTreasuryId}
                    options={formCompanyTreasuries.map((tr) => ({
                      value: tr.id,
                      label: `${tr.name}${tr.companyId === null ? " (لكل الشركات)" : ""} (${moneyFormatter(tr.currentBalance, locale)})`,
                    }))}
                    placeholder="اختر الخزينة..."
                    searchPlaceholder="ابحث عن خزينة..."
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
                <label className="mb-1 block text-xs font-semibold text-slate-600">نوع الجهة</label>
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
                  <label className="mb-1 block text-xs font-semibold text-slate-600">العميل</label>
                  <SelectWithAdd
                    value={formCustomerId}
                    onChange={(val) => {
                      setFormCustomerId(val);
                      markPartyLoading("CUSTOMER", val);
                    }}
                    options={customers.map((c) => ({ value: c.id, label: c.name }))}
                    placeholder="اختر العميل..."
                    required
                    quickAddTitle="إضافة عميل جديد"
                    quickAddFields={[
                      { key: "companyId", label: "الشركة", type: "hidden" },
                      { key: "name", label: "اسم العميل", required: true, colSpan: 2 },
                      { key: "phone", label: "الهاتف", placeholder: "01xxxxxxxxx", colSpan: 1 },
                      {
                        key: "customerType",
                        label: "نوع العميل",
                        type: "select",
                        options: [
                          { value: "INDIVIDUAL", label: "فرد" },
                          { value: "COMPANY", label: "شركة" },
                        ],
                        colSpan: 1,
                      },
                      { key: "address", label: "العنوان", colSpan: 2 },
                    ]}
                    quickAddDefaults={{ companyId: formCompanyId, customerType: "INDIVIDUAL" }}
                    quickAddEndpoint="/api/customers"
                    notifyEntities={["customers"]}
                    onQuickAddSuccess={(item) => {
                      setCustomers((prev) => (prev.some((c) => c.id === item.id) ? prev : [item, ...prev]));
                      setFormCustomerId(item.id);
                      toastSuccess("تمت إضافة العميل واختياره بنجاح");
                    }}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    {voucherModal === "RECEIPT"
                      ? "سيتم خصم المبلغ من مديونية العميل تلقائياً."
                      : "سيتم رد المبلغ وتحديث رصيد العميل/الخزينة حسب الاتجاه."}
                  </p>
                </div>
              )}

              {formPartyType === "SUPPLIER" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">المورد</label>
                  <SelectWithAdd
                    value={formSupplierId}
                    onChange={(val) => {
                      setFormSupplierId(val);
                      markPartyLoading("SUPPLIER", val);
                    }}
                    options={formSuppliers.map((s) => ({ value: s.id, label: s.name }))}
                    placeholder="اختر المورد..."
                    required
                    quickAddTitle="إضافة مورد جديد"
                    quickAddFields={[
                      { key: "companyId", label: "الشركة", type: "hidden" },
                      { key: "name", label: "اسم المورد", required: true, colSpan: 2 },
                      { key: "contactName", label: "اسم المسؤول", colSpan: 1 },
                      { key: "phone", label: "الهاتف", placeholder: "01xxxxxxxxx", colSpan: 1 },
                      { key: "address", label: "العنوان", colSpan: 2 },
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
                      toastSuccess("تمت إضافة المورد واختياره بنجاح");
                    }}
                  />
                  {formSuppliers.length === 0 && (
                    <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800">
                      لا يوجد موردون لهذه الشركة. اختر خزينة شركة أخرى أو أضف مورداً جديداً من الزر أعلاه.
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-slate-500">
                    {voucherModal === "RECEIPT"
                      ? "سيتم تسجيل استلام النقدية من المورد وإظهاره في كشف حساب المورد وتعديل رصيده."
                      : "سيتم تسجيل الدفعة كمدفوعات مورد وتحديث مستحقاته وكشف حسابه."}
                  </p>
                </div>
              )}

              {formPartyType === "EMPLOYEE" && (
                <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/50 p-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">الموظف</label>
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
                      placeholder="اختر الموظف..."
                      required
                      quickAddTitle="إضافة موظف جديد"
                      quickAddFields={[
                        { key: "companyId", label: "الشركة", type: "hidden" },
                        { key: "code", label: "كود الموظف", required: true, placeholder: "EMP-001", colSpan: 1 },
                        { key: "hireDate", label: "تاريخ التعيين", type: "date", required: true, colSpan: 1 },
                        { key: "fullName", label: "الاسم الكامل (إنجليزي)", required: true, colSpan: 1 },
                        { key: "fullNameAr", label: "الاسم بالعربية", colSpan: 1 },
                        { key: "phone", label: "الهاتف", placeholder: "01xxxxxxxxx", colSpan: 1 },
                        { key: "baseSalary", label: "الراتب الأساسي", type: "number", placeholder: "0", colSpan: 1 },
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
                        toastSuccess("تمت إضافة الموظف واختياره بنجاح");
                      }}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">نوع الدفعة</label>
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
                          {EMPLOYEE_PAYMENT_KIND_LABELS[kind]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {formEmployeePaymentKind === "SALARY" && (
                    <p className="text-[11px] leading-relaxed text-slate-600">
                      يسجل صرف راتب ويخصم من الخزينة فقط، لأن استحقاق الراتب مسجل مسبقاً في الرواتب.
                    </p>
                  )}

                  {formEmployeePaymentKind === "ADVANCE" && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-slate-600">شهر الخصم من الراتب</label>
                          <select
                            value={formDeductMonth}
                            onChange={(e) => setFormDeductMonth(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          >
                            {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                              <option key={m} value={String(m)}>
                                شهر {m}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-semibold text-slate-600">سنة الخصم</label>
                          <input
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
                        تُنشأ السلفة وتُصرف مباشرة للموظف بدون موافقات مسبقة، وتظهر تلقائياً في صفحة الرواتب.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {formPartyType === "INVESTOR" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">المستثمر</label>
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
                    placeholder="اختر المستثمر..."
                    required
                    quickAddTitle="إضافة مستثمر جديد"
                    quickAddFields={[
                      { key: "companyId", label: "الشركة", type: "hidden" },
                      { key: "name", label: "اسم المستثمر", required: true, colSpan: 2 },
                      { key: "phone", label: "الهاتف", placeholder: "01xxxxxxxxx", colSpan: 1 },
                      { key: "investedAmount", label: "مبلغ الاستثمار", type: "number", placeholder: "0", colSpan: 1 },
                      { key: "ownershipPct", label: "نسبة الملكية (%)", type: "number", placeholder: "0", colSpan: 1 },
                      { key: "monthlyProfit", label: "الربح الشهري", type: "number", placeholder: "0", colSpan: 1 },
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
                      toastSuccess("تمت إضافة المستثمر واختياره بنجاح");
                    }}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    {voucherModal === "RECEIPT"
                      ? "يتم ربط الاستلام بسجل المستثمر وإظهاره في تفاصيل المستثمر والتقرير المالي."
                      : "يتم ربط الصرف بسجل المستثمر وإظهاره في صفحة المستثمرين وتفاصيله."}
                  </p>
                </div>
              )}

              {formPartyType === "MAINTENANCE_CONTRACT" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">عقد الصيانة</label>
                  <SelectWithAdd
                    value={formContractId}
                    onChange={selectContract}
                    options={maintenanceContracts.map((contract) => ({
                      value: contract.id,
                      label: contractOptionLabel(contract),
                    }))}
                    placeholder="اختر العقد..."
                    required
                    quickAddTitle="إضافة عقد صيانة جديد"
                    quickAddFields={[
                      {
                        key: "customerId",
                        label: "العميل",
                        type: "select",
                        required: true,
                        options: customers.map((c) => ({ value: c.id, label: c.name })),
                        colSpan: 2,
                      },
                      {
                        key: "contractType",
                        label: "نوع العقد",
                        type: "select",
                        required: true,
                        options: [
                          { value: "MAINTENANCE", label: "صيانة" },
                          { value: "MAINTENANCE_ONLY", label: "صيانة فقط" },
                          { value: "MAINTENANCE_AND_PARTS", label: "صيانة وقطع غيار" },
                          { value: "MAINTENANCE_AND_PRINTING", label: "صيانة وطباعة" },
                          { value: "VISIT", label: "زيارة" },
                          { value: "WARRANTY", label: "ضمان" },
                        ],
                        colSpan: 1,
                      },
                      {
                        key: "billingCycle",
                        label: "دورة الفوترة",
                        type: "select",
                        required: true,
                        options: [
                          { value: "MONTHLY", label: "شهري" },
                          { value: "QUARTERLY", label: "ربع سنوي" },
                          { value: "HALF_YEARLY", label: "نصف سنوي" },
                          { value: "YEARLY", label: "سنوي" },
                        ],
                        colSpan: 1,
                      },
                      { key: "startDate", label: "تاريخ البداية", type: "date", required: true, colSpan: 1 },
                      { key: "endDate", label: "تاريخ النهاية", type: "date", required: true, colSpan: 1 },
                      { key: "value", label: "قيمة العقد", type: "number", required: true, placeholder: "0", colSpan: 1 },
                      { key: "notes", label: "ملاحظات", colSpan: 1 },
                    ]}
                    quickAddDefaults={{
                      contractType: "MAINTENANCE",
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
                      toastSuccess("تمت إضافة عقد الصيانة واختياره بنجاح");
                    }}
                  />
                  {selectedContract && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      إجمالي العقد: {moneyFormatter(selectedContract.value, locale)} — المتبقي:{" "}
                      {moneyFormatter(contractRemaining, locale)}
                    </p>
                  )}
                </div>
              )}

              {formPartyType === "RENTAL" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">عقد الإيجار</label>
                  <SelectWithAdd
                    value={formContractId}
                    onChange={selectContract}
                    options={rentalContracts.map((contract) => ({
                      value: contract.id,
                      label: contractOptionLabel(contract),
                    }))}
                    placeholder="اختر العقد..."
                    required
                    quickAddTitle="إضافة عقد إيجار جديد"
                    quickAddFields={[
                      { key: "contractType", label: "نوع العقد", type: "hidden" },
                      {
                        key: "customerId",
                        label: "العميل",
                        type: "select",
                        required: true,
                        options: customers.map((c) => ({ value: c.id, label: c.name })),
                        colSpan: 2,
                      },
                      {
                        key: "billingCycle",
                        label: "دورة الفوترة",
                        type: "select",
                        required: true,
                        options: [
                          { value: "MONTHLY", label: "شهري" },
                          { value: "QUARTERLY", label: "ربع سنوي" },
                          { value: "HALF_YEARLY", label: "نصف سنوي" },
                          { value: "YEARLY", label: "سنوي" },
                        ],
                        colSpan: 1,
                      },
                      { key: "value", label: "قيمة العقد", type: "number", required: true, placeholder: "0", colSpan: 1 },
                      { key: "startDate", label: "تاريخ البداية", type: "date", required: true, colSpan: 1 },
                      { key: "endDate", label: "تاريخ النهاية", type: "date", required: true, colSpan: 1 },
                      { key: "notes", label: "ملاحظات", colSpan: 2 },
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
                      toastSuccess("تمت إضافة عقد الإيجار واختياره بنجاح");
                    }}
                  />
                  {selectedContract && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      إجمالي العقد: {moneyFormatter(selectedContract.value, locale)} — المتبقي:{" "}
                      {moneyFormatter(contractRemaining, locale)}
                    </p>
                  )}
                </div>
              )}

              {formPartyType === "EXPENSE" && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">فئة المصروف</label>
                  <SelectWithAdd
                    value={formExpenseCategoryId}
                    onChange={setFormExpenseCategoryId}
                    options={formExpenseCategories.map((cat) => ({ value: cat.id, label: cat.name }))}
                    placeholder="مصروفات خزينة عامة"
                    quickAddTitle="إضافة فئة مصروف جديدة"
                    quickAddFields={[
                      { key: "companyId", label: "الشركة", type: "hidden" },
                      { key: "name", label: "اسم فئة المصروف", required: true, colSpan: 2 },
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
                      toastSuccess("تمت إضافة فئة المصروف واختيارها بنجاح");
                    }}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">يُسجل المصروف تلقائياً في وحدة المصروفات.</p>
                </div>
              )}

              {formPartyType === "OTHER" && (
                <p className="rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600">
                  حركة عامة بدون ربط بموديول آخر. استخدمها فقط للإيرادات أو المصروفات التي لا تندرج تحت أي بند أعلاه.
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
                      <span>جاري فحص موقف الحساب والأرصدة...</span>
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
                                ? "عليه للشركة"
                                : activePartyBalance.standing === "PAYABLE"
                                  ? "له عند الشركة"
                                  : activePartyBalance.standing === "SETTLED"
                                    ? "حساب متزن"
                                    : "ملخص الحساب"}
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
                              {activePartyBalance.suggestedLabel || "تعبئة المبلغ"} (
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
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.amount")}</label>
                  <input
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
                        الحد الأقصى: {moneyFormatter(contractRemaining, locale)}
                      </p>
                    )}
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.date")}</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {showNegativeWarning && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{t("treasury.negativeWarning")}</span>
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.description")}</label>
                <input
                  type="text"
                  required
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="أدخل بيان الحركة..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              {impactList.length > 0 && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-3 text-xs text-sky-900">
                  <div className="mb-1 font-bold text-sky-950">الأماكن التي سيؤثر عليها هذا الإذن تلقائياً:</div>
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
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`rounded-xl px-5 py-2 text-sm font-semibold text-white shadow-sm ${voucherModal === "RECEIPT"
                      ? "bg-emerald-600 hover:bg-emerald-700"
                      : "bg-rose-600 hover:bg-rose-700"
                    }`}
                >
                  {submitting ? "جاري الحفظ..." : "حفظ وترحيل"}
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
                <label className="mb-1 block text-xs font-semibold text-slate-600">الشركة</label>
                <select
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
                <label className="mb-1 block text-xs font-semibold text-slate-600">من خزينة</label>
                <SearchableSelect
                  value={trFromId}
                  onChange={setTrFromId}
                  options={formCompanyTreasuries.map((tr) => ({
                    value: tr.id,
                    label: `${tr.name}${tr.companyId === null ? " (لكل الشركات)" : ""} (${moneyFormatter(tr.currentBalance, locale)})`,
                  }))}
                  placeholder="اختر الخزينة..."
                  searchPlaceholder="ابحث عن خزينة..."
                  required
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">إلى خزينة</label>
                <SearchableSelect
                  value={trToId}
                  onChange={setTrToId}
                  options={formCompanyTreasuries
                    .filter((tr) => tr.id !== trFromId)
                    .map((tr) => ({
                      value: tr.id,
                      label: `${tr.name}${tr.companyId === null ? " (لكل الشركات)" : ""} (${moneyFormatter(tr.currentBalance, locale)})`,
                    }))}
                  placeholder="اختر الخزينة..."
                  searchPlaceholder="ابحث عن خزينة..."
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.amount")}</label>
                  <input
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
                  <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.date")}</label>
                  <input
                    type="date"
                    required
                    value={trDate}
                    onChange={(e) => setTrDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">{t("treasury.description")}</label>
                <input
                  type="text"
                  value={trDescription}
                  onChange={(e) => setTrDescription(e.target.value)}
                  placeholder="تحويل نقدية..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTransferModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  {submitting ? "جاري التحويل..." : "تنفيذ التحويل"}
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
                <label className="mb-1 block text-xs font-semibold text-slate-600">الشركة</label>
                <select
                  value={formCompanyId}
                  onChange={(e) => setFormCompanyId(e.target.value)}
                  required={!isGroupManager}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                >
                  {isGroupManager && <option value="">خزينة رئيسية (لكل الشركات)</option>}
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">اسم الخزينة</label>
                <input
                  type="text"
                  required
                  value={newTrName}
                  onChange={(e) => setNewTrName(e.target.value)}
                  placeholder="مثال: خزينة الفرع / حساب البنك الأهلي"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">الكود (اختياري)</label>
                  <input
                    type="text"
                    value={newTrCode}
                    onChange={(e) => setNewTrCode(e.target.value)}
                    placeholder="BANK-01"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-600">النوع</label>
                  <select
                    value={newTrType}
                    onChange={(e) => setNewTrType(e.target.value as "CASH" | "BANK" | "CUSTODY")}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  >
                    <option value="CASH">خزينة نقدية</option>
                    <option value="BANK">حساب بنكي</option>
                    <option value="CUSTODY">عهدة</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">الرصيد الافتتاحي</label>
                <input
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
                  السماح بالرصيد السالب (مرن)
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={newTrIsDefault}
                    onChange={(e) => setNewTrIsDefault(e.target.checked)}
                  />
                  افتراضية للشركة
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddTreasuryModal(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  {submitting ? "جاري الحفظ..." : "إضافة"}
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
          aria-label={`تعديل السند ${editTx.voucherNumber}`}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">تعديل السند {editTx.voucherNumber}</h2>
              <button type="button" onClick={() => setEditTx(null)} className="text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-3">
              <div><label htmlFor="edit-voucher-amount" className="text-xs font-medium text-slate-600">المبلغ</label><input id="edit-voucher-amount" type="number" value={editAmount} onChange={(e) => setEditAmount(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
              <div><label htmlFor="edit-voucher-date" className="text-xs font-medium text-slate-600">التاريخ</label><input id="edit-voucher-date" type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-600">الخزينة</label><select value={editTreasuryId} onChange={(e) => setEditTreasuryId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm">{treasuries.map(tr => <option key={tr.id} value={tr.id}>{tr.name}</option>)}</select></div>
              <div><label className="text-xs font-medium text-slate-600">البيان</label><input value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" /></div>
              <div><label className="text-xs font-medium text-slate-600">سبب التعديل (إجباري)</label><textarea value={editReason} onChange={(e) => setEditReason(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" rows={2} /></div>
              {editError && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs leading-relaxed font-medium text-rose-700">
                  {editError}
                </div>
              )}
              <div className="flex gap-2 justify-end"><button type="button" onClick={() => setEditTx(null)} className="rounded-xl border px-4 py-2 text-sm">إلغاء</button>{!editTx.isDeleted && !editTx.reversedTransactionId && !editTx.isReversed && canEdit && editTx.status === "POSTED" ? (
                <button
                  type="button"
                  onClick={handleEditTx}
                  disabled={editingTx}
                  className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60"
                >
                  {editingTx ? "جارٍ الحفظ..." : "حفظ التعديل"}
                </button>
              ) : null}</div>
              <div className="border-t pt-3">
                <div className="text-sm font-semibold text-slate-800 mb-2">سجل التعديلات</div>
                {editAudits.length === 0 ? <div className="text-xs text-slate-500">لا توجد تعديلات سابقة.</div> : (
                  <div className="space-y-2 max-h-48 overflow-auto">{editAudits.map((a) => (
                    <div key={a.id} className="rounded-lg bg-slate-50 p-2 text-xs">
                      <div className="font-semibold">{a.action} - {new Date(a.createdAt).toLocaleString("ar-EG")}</div>
                      <div>المنفذ: {a.actorName || a.actorId} {a.reason ? "| السبب: " + a.reason : ""}</div>
                      <div className="text-slate-500 break-all">قبل: {JSON.stringify(a.oldValues || {})}</div>
                      <div className="text-slate-500 break-all">بعد: {JSON.stringify(a.newValues || {})}</div>
                    </div>
                  ))}</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {reverseTx && (
        <div role="dialog" aria-modal="true" aria-label={`تأكيد عكس السند ${reverseTx.voucherNumber}`} className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">تأكيد عكس السند {reverseTx.voucherNumber}</h2>
              <button type="button" onClick={() => setReverseTx(null)} className="text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
            </div>
            <p className="text-sm text-slate-600">
              سيتم إنشاء سند عكسي وتعديل رصيد الخزينة والحسابات المرتبطة{reverseTx.voucherType === "TRANSFER" ? " (وطرفي التحويل معاً)" : ""}.
            </p>
            {reverseError && <div className="rounded-xl bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{reverseError}</div>}
            <div>
              <label htmlFor="reverse-reason" className="mb-1 block text-xs font-semibold text-slate-700">سبب العكس (إجباري)</label>
              <textarea
                id="reverse-reason"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                rows={3}
                placeholder="اكتب سبب عكس السند..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReverseTx(null)} className="rounded-xl border px-4 py-2 text-sm">إلغاء</button>
              <button type="button" onClick={submitReverseTx} className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700">تأكيد العكس</button>
            </div>
          </div>
        </div>
      )}

      <GuardedDeleteDialog
        open={Boolean(deleteTx)}
        title={`حذف السند ${deleteTx?.voucherNumber ?? ""}`}
        consequences={[
          deleteTx?.reversalOriginalDeleted
            ? "السند الأصلي لهذا السند العكسي محذوف بالفعل، فلم يبق من الزوج غيره. حذفه وحده يعدّل رصيد الخزينة بمقدار أثره، لأنه ما زال محسوباً في الرصيد."
            : (deleteTx?.isReversed || deleteTx?.reversedTransactionId)
            ? "هذا السند جزء من زوج عكسي: سيُحذف السند الأصلي والسند العكسي معًا كوحدة واحدة صافية أثرها صفر، فلن يتغيّر أي رصيد."
            : deleteTx?.voucherType === "TRANSFER"
              ? "هذا سند تحويل بين خزينتين: سيُحذف معه الطرف الآخر من نفس التحويل في الخزينة الأخرى، ورصيد الخزينتين يرجع زي ما كان قبل التحويل. لو التحويل معمول له سند عكسي، العكسي والأصلي بيتشالوا مع بعض كوحدة واحدة أثرها صفر."
              : "سيتم عكس الأثر المالي وتعديل رصيد الخزينة والحسابات المرتبطة تلقائياً.",
        ]}
        confirmLabel="تأكيد الحذف"
        busyLabel="جارٍ الحذف…"
        placeholder="اكتب سبب حذف السند..."
        error={deleteError || null}
        onCancel={() => setDeleteTx(null)}
        onConfirm={(reason) => void submitDeleteTx(reason)}
      />

    </div>
  );
}

