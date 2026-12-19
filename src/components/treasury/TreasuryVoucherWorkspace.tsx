"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Home,
  Landmark,
  MoreHorizontal,
  Printer,
  Receipt,
  RotateCcw,
  Sparkles,
  TrendingUp,
  Truck,
  Users,
  Wallet,
  Wrench,
  X,
} from "lucide-react";
import { useI18n } from "@/i18n/context";
import { formatEgyptDateISO } from "@/lib/datetime";
import { formatNumberByLocale } from "@/lib/format-number";
import { pickDefaultCompanyId } from "@/lib/default-company";
import { notifyDataChanged } from "@/lib/data-events";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { treasuryMoneyFormatter as moneyFormatter } from "@/components/reports/format";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { treasuryOptionLabel } from "@/lib/treasury-option-label";
import SearchableSelect from "@/components/SearchableSelect";
import SelectWithAdd from "@/components/SelectWithAdd";
import RefreshButton from "@/components/RefreshButton";
import PrinterLoader from "@/components/PrinterLoader";
import { DateTimeCell } from "@/components/DateTimeCell";
import type { PartyBalanceSummary } from "@/lib/treasury-party-balance";

interface Treasury {
  id: string;
  name: string;
  code: string;
  type: string;
  companyId: string | null;
  currentBalance: number;
  allowNegative: boolean;
  isDefault: boolean;
  company?: { id: string; name: string; nameAr?: string | null } | null;
}

interface Company {
  id: string;
  name: string;
  nameAr?: string | null;
}

interface SimpleParty {
  id: string;
  name: string;
  companyId?: string | null;
  companyIds?: string[] | null;
}

interface ExpenseCategory {
  id: string;
  name: string;
  companyId: string;
}

interface EmployeeOption {
  id: string;
  code: string;
  fullName: string;
  fullNameAr: string | null;
  companyId: string;
  status: string;
}

interface ContractOption {
  id: string;
  contractNumber: string;
  contractType: string;
  status: string;
  value: number;
  amountPaid: number;
  customer: { id: string; name: string } | null;
}

interface PartyOptionsState {
  employees: EmployeeOption[];
  investors: SimpleParty[];
  contracts: ContractOption[];
}

interface VoucherTx {
  id: string;
  voucherNumber: string;
  voucherType: string;
  direction: string;
  partyType: string;
  amount: number;
  transactionDate: string;
  description: string;
  status?: string;
  isReversed?: boolean;
  reversedTransactionId?: string | null;
  treasury?: { id: string; name: string; code: string; companyId?: string | null } | null;
  company?: { id: string; name: string; nameAr?: string | null } | null;
  beneficiaryCompany?: { id: string; name: string; nameAr?: string | null } | null;
  customer?: { id: string; name: string } | null;
  supplier?: { id: string; name: string } | null;
  employee?: { id: string; fullName: string; fullNameAr?: string | null } | null;
  investor?: { id: string; name: string } | null;
  contract?: { id: string; contractNumber: string } | null;
}

const EMPTY_PARTY_OPTIONS: PartyOptionsState = {
  employees: [],
  investors: [],
  contracts: [],
};

const EMPLOYEE_PAYMENT_KIND_LABELS: Record<"SALARY" | "ADVANCE", string> = {
  SALARY: "راتب / مستحقات",
  ADVANCE: "سلفة فورية",
};

const PARTY_TONE_CLASSES: Record<string, string> = {
  emerald: "border-emerald-300 bg-emerald-50 text-emerald-900",
  sky: "border-sky-300 bg-sky-50 text-sky-900",
  amber: "border-amber-300 bg-amber-50 text-amber-900",
  violet: "border-violet-300 bg-violet-50 text-violet-900",
  rose: "border-rose-300 bg-rose-50 text-rose-900",
  slate: "border-slate-300 bg-slate-100 text-slate-900",
};

const PARTY_LABELS: Record<string, string> = {
  CUSTOMER: "عميل",
  SUPPLIER: "مورد",
  EXPENSE: "مصروف",
  EMPLOYEE: "موظف",
  INVESTOR: "مستثمر",
  MAINTENANCE_CONTRACT: "عقد صيانة",
  RENTAL: "عقد إيجار",
  OTHER: "أخرى",
};

const MAINTENANCE_CONTRACT_TYPES = new Set([
  "MAINTENANCE",
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "VISIT",
  "WARRANTY",
]);

interface Props {
  voucherType: "RECEIPT" | "PAYMENT";
}

export default function TreasuryVoucherWorkspace({ voucherType }: Props) {
  const { locale } = useI18n();
  const confirmAction = useConfirm();
  const askReason = useReasonConfirm();
  const { success: toastSuccess, error: toastError } = useToast();

  const isReceipt = voucherType === "RECEIPT";
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [companies, setCompanies] = useState<Company[]>([]);
  const [allTreasuries, setAllTreasuries] = useState<Treasury[]>([]);
  const [customers, setCustomers] = useState<SimpleParty[]>([]);
  const [suppliers, setSuppliers] = useState<SimpleParty[]>([]);
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategory[]>([]);
  const [partyOptions, setPartyOptions] = useState<PartyOptionsState>(EMPTY_PARTY_OPTIONS);
  const [recentVouchers, setRecentVouchers] = useState<VoucherTx[]>([]);
  const [lastCreatedVoucher, setLastCreatedVoucher] = useState<VoucherTx | null>(null);

  const [formCompanyId, setFormCompanyId] = useState("");
  const [formTreasuryId, setFormTreasuryId] = useState("");
  /** Which company the movement is for, on the shared treasury only. */
  const [formBeneficiaryCompanyId, setFormBeneficiaryCompanyId] = useState("");
  const [formPartyType, setFormPartyType] = useState(isReceipt ? "CUSTOMER" : "SUPPLIER");
  const [formCustomerId, setFormCustomerId] = useState("");
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formEmployeeId, setFormEmployeeId] = useState("");
  const [formEmployeePaymentKind, setFormEmployeePaymentKind] = useState<"SALARY" | "ADVANCE">("SALARY");
  const [formDeductMonth, setFormDeductMonth] = useState(() => String(new Date().getMonth() + 1));
  const [formDeductYear, setFormDeductYear] = useState(() => String(new Date().getFullYear()));
  const [formInvestorId, setFormInvestorId] = useState("");
  const [formContractId, setFormContractId] = useState("");
  const [formExpenseCategoryId, setFormExpenseCategoryId] = useState("");
  const [formAmount, setFormAmount] = useState("");
  const [formDate, setFormDate] = useState(() => formatEgyptDateISO(new Date()));
  const [formDescription, setFormDescription] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [partyBalanceState, setPartyBalanceState] = useState<{
    key: string;
    data: PartyBalanceSummary;
  } | null>(null);
  const [partyBalanceFetchingKey, setPartyBalanceFetchingKey] = useState<string | null>(null);
  const [reverseTx, setReverseTx] = useState<VoucherTx | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [reverseError, setReverseError] = useState("");
  const [reversing, setReversing] = useState(false);
  const voucherRequestIdRef = useRef<string | null>(null);
  const initAppliedRef = useRef(false);
  const staticLoadedRef = useRef(false);

  const pickDefaultTreasuryForCompany = useCallback(
    (cid: string, list: Treasury[]) => {
      if (!cid) return list[0] ?? null;
      const matching = list.filter((tr) => tr.companyId === cid || tr.companyId === null);
      return (
        matching.find((tr) => tr.companyId === cid && tr.isDefault) ||
        matching.find((tr) => tr.companyId === cid) ||
        matching.find((tr) => tr.isDefault) ||
        matching[0] ||
        null
      );
    },
    [],
  );

  const fetchData = useCallback(async () => {
    try {
      const dynamicRequests: [Promise<Response>, Promise<Response>] = [
        fetch("/api/treasury?includeShared=true", { cache: "no-store" }),
        fetch(`/api/treasury/transactions?voucherType=${voucherType}&limit=12`, { cache: "no-store" }),
      ];

      if (!staticLoadedRef.current) {
        const [trRes, txRes, coRes, cuRes, suRes, catRes] = await Promise.all([
          ...dynamicRequests,
          fetch("/api/companies", { cache: "no-store" }),
          fetch("/api/customers?fields=id,name", { cache: "no-store" }),
          fetch("/api/suppliers", { cache: "no-store" }),
          fetch("/api/expense-categories", { cache: "no-store" }),
        ]);

        const [trData, txData, coData, cuData, suData, catData] = await Promise.all([
          trRes.ok ? trRes.json().catch(() => []) : [],
          txRes.ok ? txRes.json().catch(() => ({ transactions: [] })) : Promise.resolve({ transactions: [] }),
          coRes.ok ? coRes.json().catch(() => []) : [],
          cuRes.ok ? cuRes.json().catch(() => []) : [],
          suRes.ok ? suRes.json().catch(() => []) : [],
          catRes.ok ? catRes.json().catch(() => []) : [],
        ]);

        const treasuriesList: Treasury[] = Array.isArray(trData) ? trData : [];
        const companiesList: Company[] = Array.isArray(coData) ? coData : [];
        setAllTreasuries(treasuriesList);
        setRecentVouchers(Array.isArray(txData?.transactions) ? txData.transactions : []);
        setCompanies(companiesList);
        setCustomers(Array.isArray(cuData) ? cuData : []);
        setSuppliers(Array.isArray(suData) ? suData : []);
        setExpenseCategories(Array.isArray(catData) ? catData : []);
        staticLoadedRef.current = true;

        if (!initAppliedRef.current) {
          initAppliedRef.current = true;
          // Do not pre-select a company or treasury by default so the user
          // explicitly chooses where to post (prevents accidental posting to a real treasury).
          setFormCompanyId("");
          setFormTreasuryId("");
        }
        return;
      }

      const [trRes, txRes] = await Promise.all(dynamicRequests);
      const [trData, txData] = await Promise.all([
        trRes.ok ? trRes.json().catch(() => []) : [],
        txRes.ok ? txRes.json().catch(() => ({ transactions: [] })) : Promise.resolve({ transactions: [] }),
      ]);
      setAllTreasuries(Array.isArray(trData) ? trData : []);
      setRecentVouchers(Array.isArray(txData?.transactions) ? txData.transactions : []);
    } catch {
      toastError("تعذر تحميل بيانات الخزينة");
    } finally {
      setLoading(false);
    }
  }, [voucherType, pickDefaultTreasuryForCompany, toastError]);

  const { refresh, refreshing } = useAutoRefresh(
    fetchData,
    ["treasury", "customers", "suppliers", "expenses", "investors", "contracts", "hr"],
    { immediate: true },
  );

  useEffect(() => {
    if (!formCompanyId) return;
    let cancelled = false;
    fetch(`/api/treasury/party-options?companyId=${encodeURIComponent(formCompanyId)}`, {
      cache: "no-store",
    })
      .then(async (res) => (res.ok ? res.json() : EMPTY_PARTY_OPTIONS))
      .then((data) => {
        if (!cancelled) {
          setPartyOptions(data && typeof data === "object" ? data : EMPTY_PARTY_OPTIONS);
        }
      })
      .catch(() => {
        if (!cancelled) setPartyOptions(EMPTY_PARTY_OPTIONS);
      });
    return () => {
      cancelled = true;
    };
  }, [formCompanyId]);

  const selectedPartyId = useMemo(() => {
    if (formPartyType === "CUSTOMER") return formCustomerId;
    if (formPartyType === "SUPPLIER") return formSupplierId;
    if (formPartyType === "EMPLOYEE") return formEmployeeId;
    if (formPartyType === "INVESTOR") return formInvestorId;
    if (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") return formContractId;
    return "";
  }, [
    formPartyType,
    formCustomerId,
    formSupplierId,
    formEmployeeId,
    formInvestorId,
    formContractId,
  ]);

  const currentPartyBalanceKey =
    formCompanyId && selectedPartyId
      ? `${formCompanyId}:${formPartyType}:${selectedPartyId}:${voucherType}`
      : "";

  useEffect(() => {
    if (!currentPartyBalanceKey || !formCompanyId || !selectedPartyId) return;
    const controller = new AbortController();
    let cancelled = false;
    const key = currentPartyBalanceKey;
    const qs = new URLSearchParams({
      companyId: formCompanyId,
      partyType: formPartyType,
      partyId: selectedPartyId,
      voucherType,
    });

    fetch(`/api/treasury/party-balance?${qs.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (res) => (res.ok ? ((await res.json()) as PartyBalanceSummary) : null))
      .then((data) => {
        if (!cancelled && data) setPartyBalanceState({ key, data });
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setPartyBalanceFetchingKey((prev) => (prev === key ? null : prev));
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [currentPartyBalanceKey, voucherType, formCompanyId, formPartyType, selectedPartyId]);

  const activePartyBalance =
    currentPartyBalanceKey && partyBalanceState?.key === currentPartyBalanceKey
      ? partyBalanceState.data
      : null;
  const isPartyBalanceLoading =
    Boolean(currentPartyBalanceKey) &&
    !activePartyBalance &&
    partyBalanceFetchingKey === currentPartyBalanceKey;

  const formCompanyTreasuries = useMemo(
    () => allTreasuries.filter((tr) => !formCompanyId || tr.companyId === formCompanyId || tr.companyId === null),
    [allTreasuries, formCompanyId],
  );
  const selectedFormTreasury = useMemo(
    () => allTreasuries.find((tr) => tr.id === formTreasuryId) ?? null,
    [allTreasuries, formTreasuryId],
  );

  const formCustomers = useMemo(() => {
    if (!formCompanyId) return customers;
    const scoped = customers.filter(
      (c) => !Array.isArray(c.companyIds) || c.companyIds.length === 0 || c.companyIds.includes(formCompanyId),
    );
    return scoped.length > 0 ? scoped : customers;
  }, [customers, formCompanyId]);

  const formSuppliers = useMemo(
    () => suppliers.filter((s) => !formCompanyId || !s.companyId || s.companyId === formCompanyId),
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

  const amountNum = Number(formAmount);
  const projectedBalance = selectedFormTreasury
    ? Number(selectedFormTreasury.currentBalance) +
      (Number.isFinite(amountNum) && amountNum > 0 ? (isReceipt ? amountNum : -amountNum) : 0)
    : null;

  const partyCards = isReceipt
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

  const descriptionSuggestions = isReceipt
    ? [
        "تحصيل دفعة من حساب العميل",
        "تحصيل قيمة فاتورة مبيعات",
        "تحصيل قسط عقد صيانة / إيجار",
        "استرداد مبلغ من مورد",
      ]
    : [
        "سداد دفعة من مستحقات المورد",
        "صرف سلفة موظف",
        "صرف مصروفات تشغيلية",
        "صرف دفعة أرباح مستثمر",
      ];

  const markPartyLoading = (partyType: string, partyId: string) => {
    setPartyBalanceFetchingKey(
      formCompanyId && partyId ? `${formCompanyId}:${partyType}:${partyId}:${voucherType}` : null,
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
    setErrorMsg("");
  };

  const resetForNextVoucher = () => {
    setFormCustomerId("");
    setFormSupplierId("");
    setFormEmployeeId("");
    setFormInvestorId("");
    setFormContractId("");
    setFormExpenseCategoryId("");
    setFormAmount("");
    setFormDescription("");
    setPartyBalanceFetchingKey(null);
    setErrorMsg("");
    voucherRequestIdRef.current = null;
  };

  /**
   * Every failure of a voucher post goes to the banner and to a toast.
   *
   * The banner sits at the top of a long form while the save button is at the
   * bottom, so a refusal could be produced and never seen — which is how a
   * first attempt that failed could look like nothing happened at all.
   */
  const failVoucher = (message: string) => {
    setErrorMsg(message);
    toastError(message);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg("");

    if (!formCompanyId) {
      failVoucher("اختر الشركة أولاً");
      return;
    }
    if (!formTreasuryId) {
      failVoucher("اختر الخزينة أولاً");
      return;
    }
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      failVoucher("المبلغ يجب أن يكون رقماً أكبر من صفر");
      return;
    }
    if (!formDate) {
      failVoucher("اختر تاريخ الحركة أولاً");
      return;
    }
    if (!formDescription.trim()) {
      failVoucher("البيان / الوصف مطلوب");
      return;
    }
    if (
      !isReceipt &&
      selectedFormTreasury &&
      !selectedFormTreasury.allowNegative &&
      formPartyType !== "EMPLOYEE" &&
      amountNum > Number(selectedFormTreasury.currentBalance)
    ) {
      failVoucher(
        `رصيد الخزينة (${formatNumberByLocale(Number(selectedFormTreasury.currentBalance), locale)} ج.م) لا يكفي، وهذه الخزينة لا تسمح بالسحب على المكشوف`,
      );
      return;
    }
    if (formPartyType === "CUSTOMER" && !formCustomerId) {
      failVoucher("اختر العميل أولاً");
      return;
    }
    if (formPartyType === "SUPPLIER" && !formSupplierId) {
      failVoucher("اختر المورد أولاً");
      return;
    }
    if (formPartyType === "EMPLOYEE" && !formEmployeeId) {
      failVoucher("اختر الموظف أولاً");
      return;
    }
    if (formPartyType === "INVESTOR" && !formInvestorId) {
      failVoucher("اختر المستثمر أولاً");
      return;
    }
    if ((formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") && !formContractId) {
      failVoucher("اختر العقد أولاً");
      return;
    }
    if (
      selectedContract &&
      (formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") &&
      amountNum > contractRemaining
    ) {
      failVoucher("المبلغ أكبر من المتبقي على العقد");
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
        beneficiaryCompanyId: formBeneficiaryCompanyId || undefined,
        voucherType,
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
        amount: amountNum,
        transactionDate: formDate,
        description: formDescription.trim(),
        allowNegativeOverride: formPartyType === "EMPLOYEE",
        clientRequestId: voucherRequestIdRef.current,
      };

      let res = await fetch("/api/treasury/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        // The post carries a clientRequestId, so a repeat is safe; the timeout
        // is what stops the dialog waiting forever on a slow server.
        signal: AbortSignal.timeout(30_000),
      });
      let data = await res.json().catch(() => null);

      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          failVoucher(data?.error || "تم إلغاء العملية");
          return;
        }
        res = await fetch("/api/treasury/transactions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, ...acceptance }),
        });
        data = await res.json();
      }
      if (res.status === 409 && typeof data?.code === "string" && data.code.endsWith("_CONFIRM_REQUIRED")) {
        const ok = await confirmAction({
          title: "تنبيه — يرجى التأكيد",
          message: data.error || "هل تريد المتابعة؟",
          confirmLabel: "تأكيد والمتابعة",
        });
        if (!ok) {
          failVoucher(data.error || "تم إلغاء العملية");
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
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          failVoucher(
            "تم إرسال الإذن والسيرفر ما ردّش في الوقت — السند ممكن يكون اتسجل فعلاً. أعد تحميل الصفحة للتحقق قبل ما تعيد المحاولة.",
          );
          return;
        }
        failVoucher(data?.error || "تعذر حفظ الإذن");
        return;
      }

      const created = (data?.transaction ?? data) as VoucherTx | null;
      if (created?.id) {
        setLastCreatedVoucher(created);
        setRecentVouchers((prev) => [created, ...prev.filter((item) => item.id !== created.id)].slice(0, 12));
      }
      resetForNextVoucher();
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
      toastSuccess(
        isReceipt
          ? "تم تسجيل وترحيل إذن الاستلام بنجاح"
          : "تم تسجيل وترحيل إذن الصرف بنجاح",
      );
    } catch (error) {
      const maybeSaved =
        (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) ||
        (error instanceof TypeError);
      failVoucher(
        maybeSaved
          ? "تم إرسال الإذن والسيرفر ما ردّش — السند ممكن يكون اتسجل فعلاً. أعد تحميل الصفحة للتحقق قبل ما تعيد المحاولة."
          : "تعذر الاتصال بالخادم أثناء حفظ الإذن",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const submitReverseVoucher = async () => {
    if (!reverseTx || reversing) return;
    if (!reverseReason.trim()) {
      setReverseError("سبب العكس مطلوب");
      return;
    }
    setReverseError("");
    setReversing(true);
    try {
      const res = await fetch(`/api/treasury/transactions/${reverseTx.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reverse", reason: reverseReason.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setReverseError(data?.error || "تعذر عكس الإذن");
        return;
      }
      const reversedId = reverseTx.id;
      setReverseTx(null);
      setReverseReason("");
      setRecentVouchers((prev) =>
        prev.map((item) => (item.id === reversedId ? { ...item, isReversed: true } : item)),
      );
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
      toastSuccess("تم عكس الإذن وتحديث رصيد الخزينة بنجاح");
    } catch {
      setReverseError("حدث خطأ أثناء الاتصال بالخادم");
    } finally {
      setReversing(false);
    }
  };

  const recentTotal = useMemo(
    () => recentVouchers.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    [recentVouchers],
  );

  const partyNameOf = (tx: VoucherTx) =>
    tx.customer?.name ||
    tx.supplier?.name ||
    tx.employee?.fullNameAr ||
    tx.employee?.fullName ||
    tx.investor?.name ||
    tx.contract?.contractNumber ||
    PARTY_LABELS[tx.partyType] ||
    tx.partyType;

  if (loading) {
    return <PrinterLoader label={isReceipt ? "جاري تجهيز شاشة استلام النقدية..." : "جاري تجهيز شاشة صرف النقدية..."} />;
  }

  return (
    <div dir="rtl" className="space-y-5">
      {/* Header Banner */}
      <div
        className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${
          isReceipt
            ? "border-emerald-200 bg-gradient-to-l from-emerald-50/90 to-white"
            : "border-rose-200 bg-gradient-to-l from-rose-50/90 to-white"
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl shadow-sm ${
              isReceipt ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"
            }`}
          >
            {isReceipt ? <ArrowDownLeft size={24} /> : <ArrowUpRight size={24} />}
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wider text-slate-500">الخزينة</p>
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              {isReceipt ? "استلام نقدية (إذن قبض)" : "صرف نقدية (إذن صرف)"}
            </h1>
            <p className="mt-0.5 text-xs text-slate-600 sm:text-sm">
              {isReceipt
                ? "تحصيل مباشر من العملاء أو العقود أو الموردين أو المستثمرين وترحيل فوري للخزينة."
                : "صرف مباشر للموردين أو سلف/رواتب الموظفين أو المصروفات أو المستثمرين."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={isReceipt ? "/treasury/payment" : "/treasury/receipt"}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
              isReceipt
                ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            }`}
          >
            <ArrowLeftRight size={15} />
            {isReceipt ? "الانتقال إلى صرف نقدية" : "الانتقال إلى استلام نقدية"}
          </Link>
          <Link
            href="/treasury"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 sm:text-sm"
          >
            <ArrowRight size={15} />
            دفتر الخزينة
          </Link>
        </div>
      </div>

      {/* Main 2-column Workspace */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.4fr_1fr]">
        {/* Form Card */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
        >
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800 sm:text-sm"
            >
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Company & Treasury */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="voucher-company" className="mb-1 block text-xs font-semibold text-slate-700">
                الشركة *
              </label>
              <select
                id="voucher-company"
                value={formCompanyId}
                onChange={(e) => {
                  const cid = e.target.value;
                  setFormCompanyId(cid);
                  const def = pickDefaultTreasuryForCompany(cid, allTreasuries);
                  setFormTreasuryId(def?.id || "");
                  setFormCustomerId("");
                  setFormSupplierId("");
                  setFormEmployeeId("");
                  setFormInvestorId("");
                  setFormContractId("");
                  setFormExpenseCategoryId("");
                  setPartyBalanceFetchingKey(null);
                }}
                required
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
              >
                <option value="">اختر الشركة...</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameAr || c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">الخزينة *</label>
              <SearchableSelect
                value={formTreasuryId}
                onChange={(value) => {
                  setFormTreasuryId(value);
                  // A beneficiary belongs to the shared treasury; carrying a
                  // stale one onto a company treasury would be refused.
                  setFormBeneficiaryCompanyId("");
                }}
                options={formCompanyTreasuries.map((tr) => ({
                  value: tr.id,
                  label: `${treasuryOptionLabel(tr)} (${moneyFormatter(tr.currentBalance, locale)})`,
                }))}
                placeholder="اختر الخزينة..."
                searchPlaceholder="ابحث عن خزينة..."
                required
              />
            </div>

            {/* The beneficiary only means anything on the shared treasury: on a
                company's own treasury the company is already decided. */}
            {selectedFormTreasury && selectedFormTreasury.companyId === null && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  الجهة المستفيدة (اختياري)
                </label>
                <select
                  value={formBeneficiaryCompanyId}
                  onChange={(e) => setFormBeneficiaryCompanyId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
                >
                  <option value="">للمجموعة عمومًا</option>
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  بتتسجل في تقرير الشركة دي، والرصيد بيفضل على الخزينة المشتركة.
                </p>
              </div>
            )}
          </div>

          {/* Live Treasury Balance + Projected Balance */}
          {selectedFormTreasury && (
            <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <Landmark size={16} className="text-slate-500" />
                <div>
                  <span className="block text-[11px] text-slate-500">الرصيد الحالي للخزينة</span>
                  <span
                    className={`text-sm font-bold ${
                      selectedFormTreasury.currentBalance < 0 ? "text-rose-700" : "text-slate-900"
                    }`}
                  >
                    {moneyFormatter(selectedFormTreasury.currentBalance, locale)}
                  </span>
                </div>
              </div>
              {projectedBalance !== null && (
                <div>
                  <span className="block text-[11px] text-slate-500">الرصيد المتوقع بعد العملية</span>
                  <span
                    className={`text-sm font-bold ${
                      projectedBalance < 0 ? "text-rose-700" : "text-emerald-700"
                    }`}
                  >
                    {moneyFormatter(projectedBalance, locale)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Party Type Selector */}
          <div>
            <span className="mb-1.5 block text-xs font-semibold text-slate-700">نوع الجهة *</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {partyCards.map((card) => {
                const Icon = card.icon;
                const active = formPartyType === card.value;
                return (
                  <button
                    key={card.value}
                    type="button"
                    onClick={() => selectParty(card.value)}
                    className={`rounded-xl border p-2.5 text-start transition ${
                      active
                        ? `${PARTY_TONE_CLASSES[card.tone]} ring-2 ring-current/15`
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="mb-1 h-4 w-4" />
                    <span className="block text-xs font-bold">{card.label}</span>
                    <span className="mt-0.5 block text-[10px] leading-tight opacity-75">{card.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dynamic Party Selectors */}
          {formPartyType === "CUSTOMER" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">العميل *</label>
              <SelectWithAdd
                value={formCustomerId}
                onChange={(val) => {
                  setFormCustomerId(val);
                  markPartyLoading("CUSTOMER", val);
                }}
                options={formCustomers.map((c) => ({ value: c.id, label: c.name }))}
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
                  setCustomers((prev) =>
                    prev.some((c) => c.id === item.id)
                      ? prev
                      : [{ id: item.id, name: item.name, companyIds: formCompanyId ? [formCompanyId] : [] }, ...prev],
                  );
                  setFormCustomerId(item.id);
                  markPartyLoading("CUSTOMER", item.id);
                  toastSuccess("تمت إضافة العميل واختياره بنجاح");
                }}
              />
            </div>
          )}

          {formPartyType === "SUPPLIER" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">المورد *</label>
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
                  markPartyLoading("SUPPLIER", item.id);
                  toastSuccess("تمت إضافة المورد واختياره بنجاح");
                }}
              />
            </div>
          )}

          {formPartyType === "EMPLOYEE" && (
            <div className="space-y-3 rounded-xl border border-violet-200 bg-violet-50/50 p-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">الموظف *</label>
                <SelectWithAdd
                  value={formEmployeeId}
                  onChange={(value) => {
                    setFormEmployeeId(value);
                    setFormAmount("");
                    markPartyLoading("EMPLOYEE", value);
                  }}
                  options={partyOptions.employees.map((emp) => ({
                    value: emp.id,
                    label: `${emp.fullNameAr || emp.fullName}${emp.code ? ` (${emp.code})` : ""}`,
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
                    const newEmp: EmployeeOption = {
                      id: item.id,
                      code: item.code || "",
                      fullName: item.fullName || item.name || "",
                      fullNameAr: item.fullNameAr ?? null,
                      companyId: item.companyId || formCompanyId,
                      status: item.status || "ACTIVE",
                    };
                    setPartyOptions((prev) => ({
                      ...prev,
                      employees: prev.employees.some((e) => e.id === newEmp.id) ? prev.employees : [newEmp, ...prev.employees],
                    }));
                    setFormEmployeeId(newEmp.id);
                    markPartyLoading("EMPLOYEE", newEmp.id);
                    toastSuccess("تمت إضافة الموظف واختياره بنجاح");
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(["SALARY", "ADVANCE"] as const).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      setFormEmployeePaymentKind(kind);
                      setFormAmount("");
                    }}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                      formEmployeePaymentKind === kind
                        ? "border-violet-300 bg-violet-100 text-violet-900"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {EMPLOYEE_PAYMENT_KIND_LABELS[kind]}
                  </button>
                ))}
              </div>

              {formEmployeePaymentKind === "ADVANCE" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="adv-month" className="mb-1 block text-[11px] font-semibold text-slate-600">
                      شهر الخصم من الراتب
                    </label>
                    <select
                      id="adv-month"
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
                    <label htmlFor="adv-year" className="mb-1 block text-[11px] font-semibold text-slate-600">
                      سنة الخصم
                    </label>
                    <input
                      id="adv-year"
                      type="number"
                      min={2000}
                      max={2100}
                      value={formDeductYear}
                      onChange={(e) => setFormDeductYear(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {formPartyType === "INVESTOR" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">المستثمر *</label>
              <SelectWithAdd
                value={formInvestorId}
                onChange={(val) => {
                  setFormInvestorId(val);
                  markPartyLoading("INVESTOR", val);
                }}
                options={partyOptions.investors.map((inv) => ({ value: inv.id, label: inv.name }))}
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
                notifyEntities={["investors"]}
                onQuickAddSuccess={(item) => {
                  const newInv = { id: item.id, name: item.name, companyId: item.companyId || formCompanyId };
                  setPartyOptions((prev) => ({
                    ...prev,
                    investors: prev.investors.some((i) => i.id === newInv.id) ? prev.investors : [newInv, ...prev.investors],
                  }));
                  setFormInvestorId(newInv.id);
                  markPartyLoading("INVESTOR", newInv.id);
                  toastSuccess("تمت إضافة المستثمر واختياره بنجاح");
                }}
              />
              {/* The person writing the voucher is the one who needs to know
                  this: the money enters the treasury under the investor's name,
                  but it does not change the capital their share is based on. */}
              <p className="mt-2 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-xs leading-5 text-purple-800">
                السند ده بيسجّل فلوس داخلة الخزينة باسم المستثمر، وبليزوّد «إيداعات الخزينة» في كشف حسابه.
                رأس المال المسجّل اللي نسبة الملكية محسوبة عليه مش بيتغيّر من هنا — عدّله من بيانات المستثمر لو المطلوب غير كده.
              </p>
            </div>
          )}

          {(formPartyType === "MAINTENANCE_CONTRACT" || formPartyType === "RENTAL") && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                {formPartyType === "MAINTENANCE_CONTRACT" ? "عقد الصيانة *" : "عقد الإيجار *"}
              </label>
              <SearchableSelect
                value={formContractId}
                onChange={(cid) => {
                  setFormContractId(cid);
                  markPartyLoading(formPartyType, cid);
                  const contract = partyOptions.contracts.find((item) => item.id === cid);
                  if (contract) {
                    setFormAmount(String(Math.max(Number(contract.value) - Number(contract.amountPaid), 0)));
                  }
                }}
                options={(formPartyType === "MAINTENANCE_CONTRACT" ? maintenanceContracts : rentalContracts).map((c) => ({
                  value: c.id,
                  label: `${c.contractNumber}${c.customer?.name ? ` — ${c.customer.name}` : ""} (متبقي ${moneyFormatter(Math.max(Number(c.value) - Number(c.amountPaid), 0), locale)})`,
                }))}
                placeholder="اختر العقد..."
                searchPlaceholder="ابحث برقم العقد أو العميل..."
                required
              />
            </div>
          )}

          {formPartyType === "EXPENSE" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">فئة المصروف</label>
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
            </div>
          )}

          {/* Live Party Balance Preview */}
          {currentPartyBalanceKey && (isPartyBalanceLoading || activePartyBalance) && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                activePartyBalance?.standing === "RECEIVABLE"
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
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                    {activePartyBalance.subheadline && (
                      <p className="mt-1 text-[11px] opacity-85">{activePartyBalance.subheadline}</p>
                    )}
                  </div>
                  {activePartyBalance.suggestedAmount && activePartyBalance.suggestedAmount > 0 && (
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
              ) : null}
            </div>
          )}

          {/* Amount & Date */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="voucher-amount" className="mb-1 block text-xs font-semibold text-slate-700">
                المبلغ (ج.م) *
              </label>
              <input
                id="voucher-amount"
                type="number"
                step="0.01"
                min="0.01"
                required
                value={formAmount}
                onChange={(e) => setFormAmount(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base font-bold text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
              />
            </div>

            <div>
              <label htmlFor="voucher-date" className="mb-1 block text-xs font-semibold text-slate-700">
                تاريخ الحركة *
              </label>
              <input
                id="voucher-date"
                type="date"
                required
                value={formDate}
                onChange={(e) => setFormDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
              />
            </div>
          </div>

          {/* Description + Quick Templates */}
          <div>
            <label htmlFor="voucher-desc" className="mb-1 block text-xs font-semibold text-slate-700">
              البيان / الوصف *
            </label>
            <input
              id="voucher-desc"
              type="text"
              required
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder={isReceipt ? "مثال: تحصيل دفعة من العميل..." : "مثال: سداد دفعة للمورد..."}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {descriptionSuggestions.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => setFormDescription(text)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-100"
                >
                  + {text}
                </button>
              ))}
            </div>
          </div>

          {/* Submit */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={resetForNextVoucher}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50 sm:text-sm"
            >
              مسح الحقول
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold text-white shadow-sm transition disabled:opacity-50 sm:text-sm ${
                isReceipt ? "bg-emerald-600 hover:bg-emerald-700" : "bg-rose-600 hover:bg-rose-700"
              }`}
            >
              {isReceipt ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
              {submitting
                ? "جاري الحفظ والترحيل..."
                : isReceipt
                  ? "ترحيل إذن الاستلام"
                  : "ترحيل إذن الصرف"}
            </button>
          </div>
        </form>

        {/* Right/Side Column: Success Banner + Recent Vouchers */}
        <div className="space-y-4">
          {lastCreatedVoucher && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-emerald-900">
                  <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
                  <div>
                    <p className="text-xs font-bold">تم الترحيل بنجاح — {lastCreatedVoucher.voucherNumber}</p>
                    <p className="text-xs text-emerald-800">
                      {moneyFormatter(lastCreatedVoucher.amount, locale)} · {partyNameOf(lastCreatedVoucher)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-100"
                >
                  <Printer size={13} />
                  طباعة
                </button>
              </div>
            </div>
          )}

          {/* Summary Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {isReceipt ? "آخر أذون الاستلام المسجلة" : "آخر أذون الصرف المسجلة"}
                </p>
                <p className={`mt-1 text-lg font-black ${isReceipt ? "text-emerald-700" : "text-rose-700"}`}>
                  {moneyFormatter(recentTotal, locale)}{" "}
                  <span className="text-xs font-medium text-slate-400">
                    ({formatNumberByLocale(recentVouchers.length, locale)} إذن)
                  </span>
                </p>
              </div>
              <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            </div>

            <div className="mt-3 divide-y divide-slate-100">
              {recentVouchers.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">لا توجد أذون مسجلة بعد</p>
              ) : (
                recentVouchers.map((tx) => {
                  const canReverse =
                    !tx.isReversed && !tx.reversedTransactionId && (!tx.status || tx.status === "POSTED");
                  return (
                    <div key={tx.id} className="flex items-start justify-between gap-2 py-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-bold text-slate-800" dir="ltr">
                            {tx.voucherNumber}
                          </span>
                          {tx.treasury?.companyId === null && (
                            <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800">
                              خزينة مشتركة
                            </span>
                          )}
                          {tx.beneficiaryCompany && (
                            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-semibold text-violet-800">
                              لصالح {tx.beneficiaryCompany.nameAr || tx.beneficiaryCompany.name}
                            </span>
                          )}
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                            {PARTY_LABELS[tx.partyType] || tx.partyType}
                          </span>
                          {tx.isReversed && (
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                              معكوس
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate font-medium text-slate-700">{partyNameOf(tx)}</p>
                        <p className="truncate text-[11px] text-slate-400">
                          {tx.treasury?.name || "—"} · {tx.description}
                        </p>
                      </div>
                      <div className="shrink-0 text-end">
                        <p className={`font-bold ${isReceipt ? "text-emerald-700" : "text-rose-700"}`}>
                          {isReceipt ? "+" : "-"}
                          {moneyFormatter(tx.amount, locale)}
                        </p>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          <DateTimeCell value={tx.transactionDate} />
                        </div>
                        <div className="mt-1 flex items-center justify-end gap-1">
                          {canReverse && (
                            <button
                              type="button"
                              onClick={() => {
                                setReverseTx(tx);
                                setReverseReason("");
                                setReverseError("");
                              }}
                              title="عكس الإذن"
                              className="inline-flex items-center gap-0.5 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100"
                            >
                              <RotateCcw size={11} />
                              عكس
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => window.print()}
                            title="طباعة الإذن"
                            className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
                          >
                            <Printer size={11} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {reverseTx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`تأكيد عكس الإذن ${reverseTx.voucherNumber}`}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                تأكيد عكس الإذن {reverseTx.voucherNumber}
              </h2>
              <button
                type="button"
                onClick={() => setReverseTx(null)}
                className="text-slate-400 hover:text-slate-600"
                aria-label="إغلاق"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              سيتم إنشاء سند عكسي بقيمة {moneyFormatter(reverseTx.amount, locale)} وتعديل رصيد الخزينة وحساب الجهة المرتبطة تلقائياً.
            </p>
            {reverseError && (
              <div className="rounded-xl bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{reverseError}</div>
            )}
            <div>
              <label htmlFor="ws-reverse-reason" className="mb-1 block text-xs font-semibold text-slate-700">
                سبب العكس (إجباري) *
              </label>
              <textarea
                id="ws-reverse-reason"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                rows={3}
                placeholder="اكتب سبب عكس الإذن..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseTx(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={submitReverseVoucher}
                disabled={reversing}
                className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {reversing ? "جاري العكس..." : "تأكيد العكس"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
