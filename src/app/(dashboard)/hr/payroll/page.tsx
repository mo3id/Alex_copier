"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import { errorMessage } from "@/lib/prisma-errors";
import { formatEgyptDateISO, getEgyptMonth, getEgyptYear } from "@/lib/datetime";
import Pagination from "@/components/Pagination";
import FormModal from "@/components/FormModal";
import RuleWarningBanner from "@/components/RuleWarningBanner";
import SearchableSelect from "@/components/SearchableSelect";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { useConfirm, useToast } from "@/components/UIProvider";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import {
  Banknote,
  Calculator,
  Lock,
  Eye,
  Users,
  Wallet,
  Coins,
  Gift,
  AlertOctagon,
  Settings,
  Plus,
  CheckCircle2,
  Clock,
  Calendar,
  DollarSign,
  TrendingUp,
  Building,
  Info,
} from "lucide-react";

// ─────────────────────────────────────────────
// Shapes returned by the HR APIs this page reads.
// Declared here because the screen renders every field the endpoints send;
// `any` would let a renamed column render `undefined` instead of failing the
// type check. Date columns arrive as ISO strings because they cross JSON.
// ─────────────────────────────────────────────
type BonusCalcType = "FIXED_AMOUNT" | "PERCENTAGE_OF_BASIC";
type PenaltyCalcType = "FIXED_AMOUNT" | "DAILY_RATE";

interface HREmployeeRef {
  id: string;
  code: string;
  fullName: string;
  fullNameAr: string | null;
  baseSalary: number;
}

interface HRDepartmentRef {
  name: string;
  nameAr: string | null;
}

/** GET /api/hr/payroll -> `include: { Period: true, _count: { Items: true } }` */
interface PayrollRun {
  id: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  employeeCount: number;
  calculatedAt: string | null;
  createdAt: string;
  totalPaid?: number;
  disbursedAt?: string | null;
  disbursementMethod?: string | null;
  Period: PayrollPeriod;
  _count: { Items: number };
}

interface PayrollPeriod {
  id: string;
  month: number;
  year: number;
  status: string;
}

/** GET /api/hr/payroll/[id] -> `include: { Period: true, Items: { include: { Employee } } }` */
interface PayrollRunDetail {
  id: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  Period: PayrollPeriod;
  Items: PayrollItem[];
}

interface PayrollItem {
  id: string;
  employeeId: string;
  basicSalary: number;
  allowancesAmount: number;
  overtimeAmount: number;
  absenceAmount: number;
  lateAmount: number;
  loansAmount: number;
  advancesAmount: number;
  bonusesAmount: number;
  penaltiesAmount: number;
  taxAmount: number;
  employeeInsuranceAmount: number;
  netSalary: number;
  Employee: HREmployeeRef;
}

/** GET /api/hr/advances -> Employee includes Department. */
interface Advance {
  id: string;
  employeeId: string;
  amount: number;
  status: string;
  deductMonth: number | null;
  deductYear: number | null;
  reason: string;
  approvedAt: string | null;
  disbursedAt: string | null;
  disbursementMethod: string | null;
  payrollItemId: string | null;
  createdAt: string;
  Employee: HREmployeeRef & { Department: HRDepartmentRef | null };
}

/** GET /api/hr/loans -> EmployeeLoan with nested Installments. */
interface Loan {
  id: string;
  employeeId: string;
  totalAmount: number;
  monthlyAmount: number;
  installmentCount: number;
  startDate: string;
  status: string;
  reason: string;
  approvedAt: string | null;
  disbursedAt: string | null;
  disbursementMethod: string | null;
  createdAt: string;
  Employee: HREmployeeRef & { Department?: HRDepartmentRef | null };
  Installments: LoanInstallment[];
}

interface LoanInstallment {
  id: string;
  installmentNo: number;
  amount: number;
  dueDate: string;
  paidDate: string | null;
  paidMonth?: number | null;
  paidYear?: number | null;
  payrollItemId?: string | null;
  status: string;
  postponedReason: string | null;
}

interface Bonus {
  id: string;
  employeeId: string;
  title: string;
  bonusType: string;
  calcType: BonusCalcType;
  percentage: number | null;
  amount: number;
  status: string;
  targetMonth: number;
  targetYear: number;
  reason: string | null;
  approvedAt: string | null;
  createdAt: string;
  Employee: HREmployeeRef;
}

interface Penalty {
  id: string;
  employeeId: string;
  title: string;
  penaltyType: string;
  calcType: PenaltyCalcType;
  deductionDays: number | null;
  amount: number;
  status: string;
  targetMonth: number;
  targetYear: number;
  reason: string;
  approvedAt: string | null;
  createdAt: string;
  Employee: HREmployeeRef;
}

/** GET /api/hr/employees -> full Employee rows with JobTitle/Shift/User. */
interface Employee {
  id: string;
  code: string;
  fullName: string;
  fullNameAr: string | null;
  baseSalary: number;
  status?: string;
  companyId?: string;
}

interface TreasuryOption {
  id: string;
  companyId: string | null;
  name: string;
  type: string;
  currentBalance: number;
  isDefault: boolean;
}

interface AccountRef {
  id: string;
  code: string;
  name: string;
  accountType: string;
}

interface HrSettings {
  standardWorkingDays: number;
  dailyWorkingHours: number;
  overtimeWeekdayRate: number;
  overtimeWeekendRate: number;
  absenceDeductionMultiplier: number;
  lateGraceMinutes: number;
  maxAdvancePercentOfSalary: number;
  maxActiveLoansPerEmployee: number;
  maxLoanSalaryMultiple: number;
  insuranceEnabled: boolean;
  insuranceEmployeeRate: number;
  insuranceCompanyRate: number;
  insuranceMinSalary: number;
  insuranceMaxSalary: number;
  taxEnabled: boolean;
  taxPersonalExemption: number;
  payrollExpenseAccountId: string | null;
  salariesPayableAccountId: string | null;
  treasuryAccountId: string | null;
  advancesAccountId: string | null;
  loansAccountId: string | null;
  socialInsuranceAccountId: string | null;
  taxAuthorityAccountId: string | null;
}

interface MappingValidation {
  isValid: boolean;
  missingAccounts: string[];
}
export default function ComprehensivePayrollPage() {
  const { dir } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();

  // Active top-level subtab
  const [activeTab, setActiveTab] = useState<"runs" | "loans" | "bonuses" | "settings">("runs");

  // ─────────────────────────────────────────────
  // 1. PAYROLL RUNS STATE
  // ─────────────────────────────────────────────
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(true);
  const [runsPage, setRunsPage] = useState(1);
  const PAGE_SIZE = 10;

  const [selectedRunDetails, setSelectedRunDetails] = useState<PayrollRunDetail | null>(null);
  const [showCalcModal, setShowCalcModal] = useState(false);
  const [calcMonth, setCalcMonth] = useState<number>(getEgyptMonth());
  const [calcYear, setCalcYear] = useState<number>(getEgyptYear());

  // ─────────────────────────────────────────────
  // 2. ADVANCES & LOANS STATE
  // ─────────────────────────────────────────────
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loadingLoans, setLoadingLoans] = useState(false);
  const [loansSubTab, setLoansSubTab] = useState<"advances" | "loans">("advances");

  const [ruleWarn, setRuleWarn] = useState<{ kind: "advance" | "loan" | "bonus" | "penalty"; messages: string[] } | null>(null);
  const [ruleBusy, setRuleBusy] = useState(false);
  const [showAdvanceModal, setShowAdvanceModal] = useState(false);
  const [advEmployeeId, setAdvEmployeeId] = useState("");
  const [advTreasuryId, setAdvTreasuryId] = useState("");
  const [advAmount, setAdvAmount] = useState("");
  const [advMonth, setAdvMonth] = useState<number>(getEgyptMonth());
  const [advYear, setAdvYear] = useState<number>(getEgyptYear());
  const [advReason, setAdvReason] = useState("");

  const [showLoanModal, setShowLoanModal] = useState(false);
  const [loanEmployeeId, setLoanEmployeeId] = useState("");
  const [loanTreasuryId, setLoanTreasuryId] = useState("");
  const [loanAmount, setLoanAmount] = useState("");
  const [loanCount, setLoanCount] = useState("6");
  const [loanStartDate, setLoanStartDate] = useState(formatEgyptDateISO(new Date()));
  const [loanReason, setLoanReason] = useState("");

  const advRequestIdRef = useRef<string | null>(null);
  const loanRequestIdRef = useRef<string | null>(null);
  const bonusRequestIdRef = useRef<string | null>(null);
  const penaltyRequestIdRef = useRef<string | null>(null);

  const [selectedLoanForInstallments, setSelectedLoanForInstallments] = useState<Loan | null>(null);
  const [showPostponeModal, setShowPostponeModal] = useState(false);
  const [postponeInstallmentId, setPostponeInstallmentId] = useState<string | null>(null);
  const [postponeReason, setPostponeReason] = useState("");

  // ─────────────────────────────────────────────
  // 3. BONUSES & PENALTIES STATE
  // ─────────────────────────────────────────────
  const [bonuses, setBonuses] = useState<Bonus[]>([]);
  const [penalties, setPenalties] = useState<Penalty[]>([]);
  const [loadingBonuses, setLoadingBonuses] = useState(false);
  const [bonusesSubTab, setBonusesSubTab] = useState<"bonuses" | "penalties">("bonuses");

  const [showBonusModal, setShowBonusModal] = useState(false);
  const [bonusEmployeeId, setBonusEmployeeId] = useState("");
  const [bonusTitle, setBonusTitle] = useState("");
  // The bonus/penalty form has no control for these, so they are fixed rather
  // than state the user can never change.
  const bonusType = "PERFORMANCE";
  const [bonusCalcType, setBonusCalcType] = useState<BonusCalcType>("FIXED_AMOUNT");
  const [bonusPercentage, setBonusPercentage] = useState("");
  const [bonusAmount, setBonusAmount] = useState("");
  const [bonusMonth, setBonusMonth] = useState<number>(getEgyptMonth());
  const [bonusYear, setBonusYear] = useState<number>(getEgyptYear());
  const [bonusReason, setBonusReason] = useState("");

  const [showPenaltyModal, setShowPenaltyModal] = useState(false);
  const [penaltyEmployeeId, setPenaltyEmployeeId] = useState("");
  const [penaltyTitle, setPenaltyTitle] = useState("");
  const penaltyType = "ADMINISTRATIVE";
  const [penaltyCalcType, setPenaltyCalcType] = useState<PenaltyCalcType>("DAILY_RATE");
  const [penaltyDays, setPenaltyDays] = useState("1");
  const [penaltyAmount, setPenaltyAmount] = useState("");
  const [penaltyMonth, setPenaltyMonth] = useState<number>(getEgyptMonth());
  const [penaltyYear, setPenaltyYear] = useState<number>(getEgyptYear());
  const [penaltyReason, setPenaltyReason] = useState("");

  // ─────────────────────────────────────────────
  // 4. SETTINGS & ACCOUNTS STATE
  // ─────────────────────────────────────────────
  const [settings, setSettings] = useState<HrSettings | null>(null);
  const [accounts, setAccounts] = useState<AccountRef[]>([]);
  const [mappingValidation, setMappingValidation] = useState<MappingValidation | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // Common: Employees & Treasuries for Dropdowns
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [treasuries, setTreasuries] = useState<TreasuryOption[]>([]);
  const employeeSelectOptions = useMemo(
    () =>
      employees
        .filter((emp) => !emp.status || emp.status === "ACTIVE")
        .map((emp) => ({
          value: emp.id,
          label: `${emp.code} - ${emp.fullNameAr || emp.fullName} (الأساسي: ${(emp.baseSalary || 0).toLocaleString()} ج.م)`,
        })),
    [employees],
  );

  const pickDefaultTreasuryId = useCallback(
    (empId: string) => {
      const emp = employees.find((e) => e.id === empId);
      const cid = emp?.companyId;
      const matching = cid
        ? treasuries.filter((tr) => tr.companyId === cid || tr.companyId === null)
        : treasuries;
      const chosen =
        (cid ? matching.find((tr) => tr.companyId === cid && tr.isDefault) : undefined) ||
        (cid ? matching.find((tr) => tr.companyId === cid) : undefined) ||
        matching.find((tr) => tr.isDefault) ||
        matching[0];
      return chosen?.id || "";
    },
    [employees, treasuries],
  );

  const advTreasuryOptions = useMemo(() => {
    const emp = employees.find((e) => e.id === advEmployeeId);
    const cid = emp?.companyId;
    return cid ? treasuries.filter((tr) => tr.companyId === cid || tr.companyId === null) : treasuries;
  }, [employees, treasuries, advEmployeeId]);

  const loanTreasuryOptions = useMemo(() => {
    const emp = employees.find((e) => e.id === loanEmployeeId);
    const cid = emp?.companyId;
    return cid ? treasuries.filter((tr) => tr.companyId === cid || tr.companyId === null) : treasuries;
  }, [employees, treasuries, loanEmployeeId]);

  // ─────────────────────────────────────────────
  // DATA FETCHING
  // ─────────────────────────────────────────────
  // `raiseSpinner` is false for the initial load: `loadingRuns` already starts
  // true, and raising it from inside the mount effect would be a synchronous
  // setState there. Later loads go through `reloadRuns`.
  const fetchRuns = useCallback(async (raiseSpinner = true) => {
    try {
      if (raiseSpinner) setLoadingRuns(true);
      const res = await fetch("/api/hr/payroll");
      if (res.ok) setRuns(await res.json());
    } catch {
      toastError("فشل تحميل مسيرات الرواتب");
    } finally {
      setLoadingRuns(false);
    }
  }, [toastError]);

  // Refetches behind the spinner, after a mutation or a tab switch.
  const reloadRuns = () => fetchRuns(true);

  const fetchLoansAndAdvances = useCallback(async () => {
    try {
      setLoadingLoans(true);
      const [advRes, loansRes, trRes] = await Promise.all([
        fetch("/api/hr/advances", { cache: "no-store" }),
        fetch("/api/hr/loans", { cache: "no-store" }),
        fetch("/api/treasury?includeShared=true", { cache: "no-store" }),
      ]);
      if (advRes.ok) setAdvances(await advRes.json());
      if (loansRes.ok) setLoans(await loansRes.json());
      if (trRes.ok) {
        const trData = await trRes.json();
        if (Array.isArray(trData)) setTreasuries(trData);
      }
    } catch {
      toastError("فشل تحميل بيانات السلف والقروض");
    } finally {
      setLoadingLoans(false);
    }
  }, [toastError]);

  const fetchBonusesAndPenalties = async () => {
    try {
      setLoadingBonuses(true);
      const [bonRes, penRes] = await Promise.all([
        fetch("/api/hr/bonuses"),
        fetch("/api/hr/penalties"),
      ]);
      if (bonRes.ok) setBonuses(await bonRes.json());
      if (penRes.ok) setPenalties(await penRes.json());
    } catch {
      toastError("فشل تحميل بيانات الحوافز والجزاءات");
    } finally {
      setLoadingBonuses(false);
    }
  };

  const fetchSettings = async () => {
    try {
      setLoadingSettings(true);
      const res = await fetch("/api/hr/settings");
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setSettings(data.settings);
        setAccounts(data.accounts || []);
        setMappingValidation(data.mappingValidation);
      }
    } catch {
      toastError("فشل تحميل سياسات وإعدادات الـ HR");
    } finally {
      setLoadingSettings(false);
    }
  };

  // Switching tabs is a user action, so it loads that tab's data directly rather
  // than through an effect that would mirror the click back into state.
  const switchTab = (tab: typeof activeTab) => {
    setActiveTab(tab);
    if (tab === "runs") void reloadRuns();
    if (tab === "loans") void fetchLoansAndAdvances();
    if (tab === "bonuses") void fetchBonusesAndPenalties();
    if (tab === "settings") void fetchSettings();
  };

  // The requests are issued inline and their results applied in `.then`
  // callbacks. Calling the fetchers themselves from the effect body is a
  // synchronous setState (the `setState`-in-effect rule); in a promise chain
  // every state change happens in a callback instead, so the first paint is
  // not followed by a cascading render.
  useEffect(() => {
    Promise.all([
      fetch("/api/hr/employees"),
      fetch("/api/hr/payroll"),
      fetch("/api/treasury?includeShared=true"),
    ])
      .then(async ([empRes, runRes, trRes]) => {
        if (empRes.ok) setEmployees(await empRes.json());
        if (runRes.ok) setRuns(await runRes.json());
        if (trRes.ok) {
          const trData = await trRes.json();
          if (Array.isArray(trData)) setTreasuries(trData);
        }
      })
      .catch(() => {
        toastError("فشل تحميل بيانات الرواتب");
      })
      .finally(() => {
        setLoadingRuns(false);
      });
  }, [toastError]);

  const refreshActiveHrData = useCallback(async () => {
    if (activeTab === "loans") {
      await fetchLoansAndAdvances();
    } else if (activeTab === "runs") {
      await fetchRuns(false);
    }
  }, [activeTab, fetchLoansAndAdvances, fetchRuns]);

  useAutoRefresh(refreshActiveHrData, ["hr", "treasury"]);

  // ─────────────────────────────────────────────
  // RUNS ACTIONS
  // ─────────────────────────────────────────────
  const handleCalculatePayroll = (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      try {
        const res = await fetch("/api/hr/payroll", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "calculate",
            month: Number(calcMonth),
            year: Number(calcYear),
          }),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "فشل احتساب مسير الرواتب");

        toastSuccess("تم احتساب مسير الرواتب بنجاح");
        setShowCalcModal(false);
        notifyDataChanged(["hr", "treasury"]);
        fetchRuns();
      } catch (err) {
        toastError(errorMessage(err, "حدث خطأ غير متوقع"));
      }
    });
  };

  const handleLockRun = async (runId: string) => {
    const ok = await confirmAction({
      title: "قفل مسير الرواتب",
      message:
        "سيتم قفل الكشف نهائياً (استحقاق)، وتحديث السلف والأقساط كمدفوعة، وتوليد القيد المحاسبي المتوازن في شجرة الحسابات. الصرف النقدي يتم بخطوة منفصلة بعد القفل. هل تريد المتابعة؟",
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lock", runId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل قفل الكشف");

      toastSuccess("تم قفل كشف الرواتب وتوليد القيد المحاسبي بنجاح!");
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleDisburseRun = async (runId: string) => {
    const ok = await confirmAction({
      title: "صرف رواتب الكشف",
      message:
        "سيتم صرف صافي رواتب هذا الكشف من حساب الخزينة/البنك، وتوليد قيد نقدي (مدين مستحقات الرواتب - دائن الخزينة). هل تريد المتابعة؟",
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disburse", runId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل صرف الرواتب");

      toastSuccess("تم صرف رواتب الكشف وتوليد القيد النقدي بنجاح");
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleViewRunDetails = async (runId: string) => {
    try {
      const res = await fetch(`/api/hr/payroll/${runId}`);
      if (res.ok) {
        const fullRun = await res.json();
        setSelectedRunDetails(fullRun);
      } else {
        toastError("تعذر جلب تفاصيل الكشف");
      }
    } catch {
      toastError("حدث خطأ في جلب التفاصيل");
    }
  };

  // ─────────────────────────────────────────────
  // ADVANCES & LOANS ACTIONS
  // ─────────────────────────────────────────────
  const handleRequestAdvance = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (ruleBusy) return;
    if (!advEmployeeId) {
      toastError("يرجى اختيار الموظف أولاً");
      return;
    }
    if (!advRequestIdRef.current) {
      advRequestIdRef.current = globalThis.crypto.randomUUID();
    }
    setRuleBusy(true);
    try {
      const res = await fetch("/api/hr/advances", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(force ? { force: true } : {}),
          employeeId: advEmployeeId,
          treasuryId: advTreasuryId || undefined,
          amount: parseFloat(advAmount),
          deductMonth: Number(advMonth),
          deductYear: Number(advYear),
          reason: advReason,
          clientRequestId: advRequestIdRef.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === "RULE_WARNING") {
        setRuleWarn({ kind: "advance", messages: Array.isArray(data.warnings) && data.warnings.length ? data.warnings : [data.error || "مخالفة لقواعد العمل"] });
        return;
      }
      if (!res.ok) throw new Error(data.error || "فشل تسجيل وصرف السلفة");

      advRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess("تم تسجيل السلفة وصرفها من الخزينة بنجاح");
      setShowAdvanceModal(false);
      setAdvAmount("");
      setAdvReason("");
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setRuleBusy(false);
    }
  };

  const handleAdvanceAction = async (id: string, action: "disburse" | "cancel" | "repay") => {
    const actionLabel =
      action === "disburse"
        ? "تفعيل وصرف"
        : action === "cancel"
          ? "إلغاء وعكس"
          : "سداد نقدي مباشر لـ";
    const ok = await confirmAction({
      title: `${actionLabel} السلفة`,
      message:
        action === "repay"
          ? "هل أنت متأكد من تسجيل سداد نقدي مباشر لهذه السلفة؟ سيتم إغلاقها فورياً وتوريد المبلغ للخزينة وتجنب خصمها من الراتب."
          : action === "cancel"
            ? "هل أنت متأكد من إلغاء هذه السلفة؟ سيتم عكس أثرها من الخزينة تلقائياً ولن تُخصم من الراتب."
            : `هل أنت متأكد من رغبتك في ${actionLabel} هذه السلفة؟`,
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/advances", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `فشل ${actionLabel} السلفة`);

      toastSuccess(`تم ${actionLabel} السلفة بنجاح`);
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleRepayAdvance = async (adv: Advance) => {
    const empName = adv.Employee?.fullNameAr || adv.Employee?.fullName || "الموظف";
    const ok = await confirmAction({
      title: "تسجيل سداد نقدي مباشر للسلفة",
      message: `هل أنت متأكد من تسجيل سداد نقدي مباشر للسلفة بمبلغ (${adv.amount.toLocaleString()} ج.م) للموظف (${empName})؟\n\nسيتم توريد المبلغ للخزينة وإغلاق السلفة فورياً، ولن يتم خصمها من مسير الراتب الشهري لشهر ${adv.deductMonth}/${adv.deductYear}.`,
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/advances", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: adv.id, action: "repay" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل تسجيل سداد السلفة");

      toastSuccess(`تم تسجيل سداد السلفة (${adv.amount.toLocaleString()} ج.م) نقداً وتوريده للخزينة بنجاح`);
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ أثناء سداد السلفة"));
    }
  };

  const handleCreateLoan = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (ruleBusy) return;
    if (!loanEmployeeId) {
      toastError("يرجى اختيار الموظف أولاً");
      return;
    }
    if (!loanRequestIdRef.current) {
      loanRequestIdRef.current = globalThis.crypto.randomUUID();
    }
    setRuleBusy(true);
    try {
      const res = await fetch("/api/hr/loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(force ? { force: true } : {}),
          employeeId: loanEmployeeId,
          treasuryId: loanTreasuryId || undefined,
          totalAmount: parseFloat(loanAmount),
          installmentCount: parseInt(loanCount),
          startDate: loanStartDate,
          reason: loanReason,
          clientRequestId: loanRequestIdRef.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === "RULE_WARNING") {
        setRuleWarn({ kind: "loan", messages: Array.isArray(data.warnings) && data.warnings.length ? data.warnings : [data.error || "مخالفة لقواعد العمل"] });
        return;
      }
      if (!res.ok) throw new Error(data.error || "فشل إنشاء القرض");

      loanRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess("تم إنشاء القرض وصرفه من الخزينة وجدولة الأقساط بنجاح");
      setShowLoanModal(false);
      setLoanAmount("");
      setLoanReason("");
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setRuleBusy(false);
    }
  };

  const handleLoanAction = async (loanId: string, action: "disburse" | "cancel") => {
    const actionLabel = action === "cancel" ? "إلغاء وعكس" : "تفعيل وصرف";
    const ok = await confirmAction({
      title: `${actionLabel} القرض`,
      message:
        action === "cancel"
          ? "هل أنت متأكد من إلغاء هذا القرض؟ سيتم عكس أثره من الخزينة وإلغاء الأقساط غير المسددة."
          : `هل أنت متأكد من رغبتك في ${actionLabel} هذا القرض؟`,
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/loans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loanId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `فشل ${actionLabel} القرض`);

      toastSuccess(`تم ${actionLabel} القرض بنجاح`);
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handlePostponeInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postponeInstallmentId) return;

    try {
      const res = await fetch("/api/hr/loans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "postponeInstallment",
          installmentId: postponeInstallmentId,
          reason: postponeReason,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل تأجيل القسط");

      toastSuccess("تم تأجيل القسط وإضافة قسط بديل في نهاية الجدول بنجاح");
      setShowPostponeModal(false);
      setPostponeReason("");
      fetchLoansAndAdvances();
      if (selectedLoanForInstallments) {
        // Refresh open loan modal
        const refreshedLoans: Loan[] = await (await fetch("/api/hr/loans")).json();
        const updatedLoan = refreshedLoans.find((l) => l.id === selectedLoanForInstallments.id);
        if (updatedLoan) setSelectedLoanForInstallments(updatedLoan);
      }
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleEarlyPayoffInstallment = async (installmentId: string) => {
    const ok = await confirmAction({
      title: "سداد مبكر للقسط",
      message: "هل تريد تأكيد سداد هذا القسط مقدماً وإغلاقه؟",
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/loans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "earlyPayoffInstallment",
          installmentId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل السداد المبكر");

      toastSuccess("تم سداد القسط بنجاح وتوريد المبلغ للخزينة");
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
      if (selectedLoanForInstallments) {
        const refreshedLoans: Loan[] = await (await fetch("/api/hr/loans")).json();
        const updatedLoan = refreshedLoans.find((l) => l.id === selectedLoanForInstallments.id);
        if (updatedLoan) setSelectedLoanForInstallments(updatedLoan);
      }
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handlePayNextInstallment = async (loan: Loan) => {
    const nextInst = loan.Installments?.filter((i) => i.status === "PENDING_PAY")
      .sort((a, b) => a.installmentNo - b.installmentNo)[0];

    if (!nextInst) {
      toastError("لا توجد أقساط متبقية بانتظار السداد في هذا القرض");
      return;
    }

    const empName = loan.Employee?.fullNameAr || loan.Employee?.fullName || "الموظف";
    const ok = await confirmAction({
      title: `سداد القسط رقم ${nextInst.installmentNo} نقداً`,
      message: `هل تريد تسجيل سداد القسط رقم (${nextInst.installmentNo}) بمبلغ (${nextInst.amount.toLocaleString()} ج.م) للموظف (${empName}) نقداً الآن؟\n\nسيتم إغلاق القسط فوراً ولن يتم خصمه من الراتب القادم.`,
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/loans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "earlyPayoffInstallment",
          installmentId: nextInst.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل سداد القسط");

      toastSuccess(`تم سداد القسط رقم ${nextInst.installmentNo} (${nextInst.amount.toLocaleString()} ج.م) وتوريده للخزينة بنجاح`);
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
      if (selectedLoanForInstallments) {
        const refreshedLoans: Loan[] = await (await fetch("/api/hr/loans")).json();
        const updatedLoan = refreshedLoans.find((l) => l.id === selectedLoanForInstallments.id);
        if (updatedLoan) setSelectedLoanForInstallments(updatedLoan);
      }
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ أثناء سداد القسط"));
    }
  };

  const handleEarlyPayoffLoan = async (loan: Loan) => {
    const pendingInsts = loan.Installments?.filter((i) => i.status === "PENDING_PAY") || [];
    const remainingAmount = pendingInsts.reduce((sum, i) => sum + i.amount, 0);

    if (pendingInsts.length === 0 || remainingAmount <= 0) {
      toastError("القرض مسدد بالكامل مسبقاً ولا توجد مبالغ متبقية");
      return;
    }

    const empName = loan.Employee?.fullNameAr || loan.Employee?.fullName || "الموظف";
    const ok = await confirmAction({
      title: "سداد كامل المبلغ المتبقي من القرض",
      message: `هل تريد تأكيد سداد كامل المتبقي من القرض (${remainingAmount.toLocaleString()} ج.م) لعدد (${pendingInsts.length}) قسط متبقي للموظف (${empName})؟\n\nسيتم إغلاق القرض وجميع أقساطه نهائياً وإيقاف أي استقطاعات مستقبلية له.`,
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/loans", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "earlyPayoffLoan",
          loanId: loan.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل سداد كامل القرض");

      toastSuccess(`تم سداد كامل المتبقي من القرض (${remainingAmount.toLocaleString()} ج.م) وتوريده للخزينة بنجاح`);
      notifyDataChanged(["hr", "treasury"]);
      fetchLoansAndAdvances();
      if (selectedLoanForInstallments) {
        const refreshedLoans: Loan[] = await (await fetch("/api/hr/loans")).json();
        const updatedLoan = refreshedLoans.find((l) => l.id === selectedLoanForInstallments.id);
        if (updatedLoan) setSelectedLoanForInstallments(updatedLoan);
      }
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ أثناء سداد كامل القرض"));
    }
  };

  // ─────────────────────────────────────────────
  // BONUSES & PENALTIES ACTIONS
  // ─────────────────────────────────────────────
  const handleCreateBonus = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (ruleBusy) return;
    if (!bonusEmployeeId) {
      toastError("يرجى اختيار الموظف أولاً");
      return;
    }
    if (!bonusRequestIdRef.current) {
      bonusRequestIdRef.current = globalThis.crypto.randomUUID();
    }
    setRuleBusy(true);
    try {
      const res = await fetch("/api/hr/bonuses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(force ? { force: true } : {}),
          employeeId: bonusEmployeeId,
          title: bonusTitle,
          bonusType,
          calcType: bonusCalcType,
          percentage: bonusPercentage ? parseFloat(bonusPercentage) : undefined,
          amount: bonusAmount ? parseFloat(bonusAmount) : undefined,
          targetMonth: Number(bonusMonth),
          targetYear: Number(bonusYear),
          reason: bonusReason,
          clientRequestId: bonusRequestIdRef.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === "RULE_WARNING") {
        setRuleWarn({ kind: "bonus", messages: Array.isArray(data.warnings) && data.warnings.length ? data.warnings : [data.error || "مخالفة لقواعد العمل"] });
        return;
      }
      if (!res.ok) throw new Error(data.error || "فشل تسجيل المكافأة");

      bonusRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess("تم تسجيل وتفعيل المكافأة مباشرة بنجاح");
      setShowBonusModal(false);
      setBonusTitle("");
      setBonusAmount("");
      setBonusPercentage("");
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setRuleBusy(false);
    }
  };

  const handleBonusAction = async (id: string, action: "cancel") => {
    const ok = await confirmAction({
      title: "إلغاء المكافأة",
      message: "هل أنت متأكد من إلغاء هذه المكافأة؟ لن تُحتسب في مسير الرواتب.",
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/bonuses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل إلغاء المكافأة");

      toastSuccess("تم إلغاء المكافأة بنجاح");
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleCreatePenalty = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (ruleBusy) return;
    if (!penaltyEmployeeId) {
      toastError("يرجى اختيار الموظف أولاً");
      return;
    }
    if (!penaltyRequestIdRef.current) {
      penaltyRequestIdRef.current = globalThis.crypto.randomUUID();
    }
    setRuleBusy(true);
    try {
      const res = await fetch("/api/hr/penalties", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(force ? { force: true } : {}),
          employeeId: penaltyEmployeeId,
          title: penaltyTitle,
          penaltyType,
          calcType: penaltyCalcType,
          deductionDays: penaltyDays ? parseFloat(penaltyDays) : undefined,
          amount: penaltyAmount ? parseFloat(penaltyAmount) : undefined,
          targetMonth: Number(penaltyMonth),
          targetYear: Number(penaltyYear),
          reason: penaltyReason,
          clientRequestId: penaltyRequestIdRef.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data?.code === "RULE_WARNING") {
        setRuleWarn({ kind: "penalty", messages: Array.isArray(data.warnings) && data.warnings.length ? data.warnings : [data.error || "مخالفة لقواعد العمل"] });
        return;
      }
      if (!res.ok) throw new Error(data.error || "فشل تسجيل الجزاء");

      penaltyRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess("تم تسجيل وتفعيل الجزاء مباشرة بنجاح");
      setShowPenaltyModal(false);
      setPenaltyTitle("");
      setPenaltyAmount("");
      setPenaltyReason("");
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setRuleBusy(false);
    }
  };

  const handlePenaltyAction = async (id: string, action: "cancel") => {
    const ok = await confirmAction({
      title: "إلغاء الجزاء",
      message: "هل أنت متأكد من إلغاء هذا الجزاء؟ لن يُخصم في مسير الرواتب.",
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/penalties", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل إلغاء الجزاء");

      toastSuccess("تم إلغاء الجزاء بنجاح");
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  // ─────────────────────────────────────────────
  // SETTINGS & ACCOUNTS SAVE
  // ─────────────────────────────────────────────
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;

    try {
      setSavingSettings(true);
      const res = await fetch("/api/hr/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل حفظ الإعدادات");

      toastSuccess("تم تحديث سياسات وإعدادات الـ HR والربط المحاسبي بنجاح");
      fetchSettings();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div dir={dir} className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-white p-6 rounded-xl shadow-sm border border-gray-100">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Banknote className="text-blue-600 shrink-0" size={28} />
            إدارة مسيرات الرواتب والسلف والحوافز
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            منظومة مالية متكاملة لاحتساب الأجور، الخصومات التلقائية، السلف، الأقساط، والقيود المحاسبية.
          </p>
        </div>

        {/* Subtabs Switcher */}
        <div className="flex bg-gray-100 p-1.5 rounded-xl gap-1 text-sm font-medium w-full sm:w-auto overflow-x-auto">
          <button
            onClick={() => switchTab("runs")}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-all whitespace-nowrap ${
              activeTab === "runs"
                ? "bg-white text-blue-700 shadow-sm font-semibold"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Calculator size={16} />
            مسيرات الرواتب
          </button>
          <button
            onClick={() => switchTab("loans")}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-all whitespace-nowrap ${
              activeTab === "loans"
                ? "bg-white text-blue-700 shadow-sm font-semibold"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Coins size={16} />
            السلف والقروض
          </button>
          <button
            onClick={() => switchTab("bonuses")}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-all whitespace-nowrap ${
              activeTab === "bonuses"
                ? "bg-white text-blue-700 shadow-sm font-semibold"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Gift size={16} />
            الحوافز والجزاءات
          </button>
          <button
            onClick={() => switchTab("settings")}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-all whitespace-nowrap ${
              activeTab === "settings"
                ? "bg-white text-blue-700 shadow-sm font-semibold"
                : "text-gray-600 hover:text-gray-900"
            }`}
          >
            <Settings size={16} />
            سياسات HR والحسابات
          </button>
        </div>
      </div>

      {/* ───────────────────────────────────────────── */}
      {/* TAB 1: PAYROLL RUNS                           */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "runs" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <Calculator size={20} className="text-blue-600" />
              كشوفات ومسيرات الرواتب الشهرية
            </h2>
            <div className="flex items-center gap-2">
              <RefreshButton onRefresh={fetchRuns} refreshing={loadingRuns} />
              <button
                onClick={() => setShowCalcModal(true)}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
              >
                <Calculator size={18} className="shrink-0" />
                احتساب مسير جديد
              </button>
            </div>
          </div>

          <StatsCards
            columns={4}
            stats={[
              { label: "إجمالي المسيرات", value: runs.length.toLocaleString("en-US"), icon: <Banknote size={18} />, tone: "sky" },
              { label: "الموظفون المشمولون", value: runs.reduce((sum, r) => sum + (r.employeeCount || 0), 0).toLocaleString("en-US"), icon: <Users size={18} />, tone: "green" },
              { label: "إجمالي الأجور المحتسبة", value: `${runs.reduce((sum, r) => sum + (r.totalGross || 0), 0).toLocaleString("en-US")} ج.م`, icon: <TrendingUp size={18} />, tone: "amber" },
              { label: "صافي المستحقات المصروفة", value: `${runs.reduce((sum, r) => sum + (r.totalNet || 0), 0).toLocaleString("en-US")} ج.م`, icon: <Wallet size={18} />, tone: "emerald" },
            ]}
          />

          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 font-semibold text-start">الشهر / الفترة</th>
                    <th className="p-3 font-semibold text-start">عدد الموظفين</th>
                    <th className="p-3 font-semibold text-start">إجمالي الأجور</th>
                    <th className="p-3 font-semibold text-start">إجمالي الخصومات</th>
                    <th className="p-3 font-semibold text-start">الصافي للموظفين</th>
                    <th className="p-3 font-semibold text-start">الحالة</th>
                    <th className="p-3 font-semibold text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        لم يتم احتساب أي مسيرات رواتب حتى الآن. اضغط &quot;احتساب مسير جديد&quot; للبدء.
                      </td>
                    </tr>
                  ) : (
                    runs.slice((runsPage - 1) * PAGE_SIZE, runsPage * PAGE_SIZE).map((r) => (
                      <tr key={r.id} className="hover:bg-gray-50 transition-colors">
                        <td className="p-3 font-bold text-gray-900">
                          شهر {r.Period?.month} / {r.Period?.year}
                        </td>
                        <td className="p-3 font-medium text-gray-700">{r.employeeCount} موظف</td>
                        <td className="p-3 font-semibold text-emerald-600">{r.totalGross.toLocaleString("en-US")} ج.م</td>
                        <td className="p-3 font-semibold text-rose-600">{r.totalDeductions.toLocaleString("en-US")} ج.م</td>
                        <td className="p-3 font-extrabold text-blue-700">{r.totalNet.toLocaleString("en-US")} ج.م</td>
                        <td className="p-3">
                          {(r.status === "CALCULATED" || r.status === "APPROVED") && (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                              محسوب وجاهز للقفل
                            </span>
                          )}
                          {r.status === "LOCKED" && (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1 w-fit">
                              <Lock size={12} />
                              مقفل (Locked)
                            </span>
                          )}
                          {r.disbursedAt && (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-700 border border-sky-200 mt-1 block w-fit">
                              تم الصرف (Paid)
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => handleViewRunDetails(r.id)}
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                              title="عرض المفردات"
                            >
                              <Eye size={18} />
                            </button>

                            {(r.status === "CALCULATED" || r.status === "APPROVED") && (
                              <button
                                onClick={() => handleLockRun(r.id)}
                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                              >
                                <Lock size={13} />
                                قفل وترحيل
                              </button>
                            )}

                            {r.status === "LOCKED" && !r.disbursedAt && (
                              <button
                                onClick={() => handleDisburseRun(r.id)}
                                className="px-3 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                              >
                                <Wallet size={13} />
                                صرف الرواتب
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {runs.length > PAGE_SIZE && (
              <div className="p-3 border-t border-gray-100 flex justify-end">
                <Pagination
                  currentPage={runsPage}
                  totalPages={Math.ceil(runs.length / PAGE_SIZE)}
                  onPageChange={setRunsPage}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────── */}
      {/* TAB 2: LOANS & ADVANCES                       */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "loans" && (
        <div className="space-y-6">
          {/* Sub-navigation & Top Controls */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex bg-gray-100 p-1 rounded-lg gap-1 text-sm font-semibold">
              <button
                onClick={() => setLoansSubTab("advances")}
                className={`px-4 py-2 rounded-md transition-all ${
                  loansSubTab === "advances" ? "bg-white text-blue-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                السلف الآنية (Advances)
              </button>
              <button
                onClick={() => setLoansSubTab("loans")}
                className={`px-4 py-2 rounded-md transition-all ${
                  loansSubTab === "loans" ? "bg-white text-blue-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                القروض المجدولة والأقساط (Loans)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <RefreshButton onRefresh={fetchLoansAndAdvances} refreshing={loadingLoans} />
              {loansSubTab === "advances" ? (
                <button
                  onClick={() => {
                    advRequestIdRef.current = null;
                    setRuleWarn(null);
                    setShowAdvanceModal(true);
                  }}
                  className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
                >
                  <Plus size={16} />
                  تسجيل سلفة جديدة
                </button>
              ) : (
                <button
                  onClick={() => {
                    loanRequestIdRef.current = null;
                    setRuleWarn(null);
                    setShowLoanModal(true);
                  }}
                  className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
                >
                  <Plus size={16} />
                  إنشاء قرض مجدول
                </button>
              )}
            </div>
          </div>

          {/* STATS & GUIDANCE BANNER */}
          {(() => {
            const nonRejectedAdvances = advances.filter((a) => a.status !== "REJECTED");
            const totalAdvancesSum = nonRejectedAdvances.reduce((s, a) => s + (a.amount || 0), 0);
            const activeAdvancesCount = advances.filter((a) => a.status === "APPROVED" || a.status === "DEDUCTING").length;
            const activeAdvancesSum = advances.filter((a) => a.status === "APPROVED" || a.status === "DEDUCTING").reduce((s, a) => s + (a.amount || 0), 0);
            const completedAdvancesCount = advances.filter((a) => a.status === "COMPLETED").length;
            const completedAdvancesSum = advances.filter((a) => a.status === "COMPLETED").reduce((s, a) => s + (a.amount || 0), 0);
            const cancelledAdvancesSum = advances.filter((a) => a.status === "REJECTED").reduce((s, a) => s + (a.amount || 0), 0);

            const nonRejectedLoans = loans.filter((l) => l.status !== "REJECTED");
            const totalLoansSum = nonRejectedLoans.reduce((s, l) => s + (l.totalAmount || 0), 0);
            let totalLoansPaidSum = 0;
            let totalLoansRemainingSum = 0;
            let activeLoansCount = 0;
            for (const l of nonRejectedLoans) {
              if (l.status === "DEDUCTING" || l.status === "APPROVED") activeLoansCount++;
              for (const inst of (l.Installments || [])) {
                if (inst.status === "PAID") totalLoansPaidSum += inst.amount;
                else if (inst.status === "PENDING_PAY") totalLoansRemainingSum += inst.amount;
              }
            }

            return (
              <div className="space-y-4">
                {/* GUIDANCE BANNER */}
                <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-emerald-50 border border-blue-200/80 rounded-xl p-4 shadow-xs">
                  <div className="flex items-start gap-3">
                    <div className="p-2 bg-blue-600 text-white rounded-lg shadow-xs mt-0.5 shrink-0">
                      <Info size={20} />
                    </div>
                    <div className="space-y-1.5 text-xs text-gray-700 w-full">
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <h4 className="font-bold text-sm text-gray-900 flex items-center gap-2">
                          <span>دليل المحاسب والمدير المالي: آلية السلف والقروض الموحدة مع الخزينة</span>
                          <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full text-[11px] font-semibold">تنفيذ فوري بدون موافقات</span>
                        </h4>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        <div className="bg-white/85 p-3 rounded-lg border border-blue-100 shadow-2xs">
                          <p className="font-bold text-blue-900 flex items-center gap-1.5 mb-1 text-xs">
                            <Calendar size={14} className="text-blue-600" />
                            1. تسجيل وصرف فوري + خصم آلي من الراتب
                          </p>
                          <p className="text-gray-600 text-[11px] leading-relaxed">
                            أي سلفة أو قرض يتم تسجيله من هنا أو من <b>الخزينة</b> يُصرف مباشرة ويُسجل في نفس اللحظة، ويُخصم تلقائياً عند قفل مسير الرواتب الشهري لتتحول حالته إلى <b>«مسددة بالمرتب»</b>.
                          </p>
                        </div>
                        <div className="bg-white/85 p-3 rounded-lg border border-emerald-100 shadow-2xs">
                          <p className="font-bold text-emerald-900 flex items-center gap-1.5 mb-1 text-xs">
                            <Wallet size={14} className="text-emerald-600" />
                            2. السداد النقدي المباشر للخزينة
                          </p>
                          <p className="text-gray-600 text-[11px] leading-relaxed">
                            إذا سدد الموظف كاش، اضغط زر <b>«سداد نقدي مباشر»</b> أو <b>«سداد قسط»</b> أو <b>«سداد كامل القرض»</b> لإغلاق المستحق وتوريد النقدية للخزينة فورياً دون خصمه من الراتب.
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* KPI CARDS */}
                {loansSubTab === "advances" ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">إجمالي السلف النشطة والمسددة</span>
                        <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><Coins size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-gray-900 mt-2">{totalAdvancesSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-gray-500">{nonRejectedAdvances.length} سلفة فعالة</span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">سلف مجدولة للخصم</span>
                        <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg"><Calendar size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-indigo-700 mt-2">{activeAdvancesSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-indigo-600 font-medium">{activeAdvancesCount} نشطة للخصم من الراتب</span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">سلف مسددة ومغلقة</span>
                        <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg"><CheckCircle2 size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-emerald-700 mt-2">{completedAdvancesSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-emerald-600 font-medium">{completedAdvancesCount} مسددة بالمرتب أو نقداً</span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">سلف ملغاة / معكوسة</span>
                        <div className="p-2 bg-rose-50 text-rose-600 rounded-lg"><Clock size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-rose-700 mt-2">{cancelledAdvancesSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-rose-600 font-medium">لا تُخصم من الراتب</span>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">إجمالي مبالغ القروض</span>
                        <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><Banknote size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-gray-900 mt-2">{totalLoansSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-gray-500">{loans.length} قرض مسجل</span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">إجمالي المحصل والمسدد</span>
                        <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg"><CheckCircle2 size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-emerald-700 mt-2">{totalLoansPaidSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-emerald-600 font-medium">تم تحصيله من الأقساط</span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">صافي المتبقي للتحصيل</span>
                        <div className="p-2 bg-amber-50 text-amber-600 rounded-lg"><Wallet size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-amber-700 mt-2">{totalLoansRemainingSum.toLocaleString()} ج.م</p>
                      <span className="text-[11px] text-amber-600 font-medium">أقساط جارية مستحقة</span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-gray-500">القروض النشطة الجارية</span>
                        <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg"><TrendingUp size={16} /></div>
                      </div>
                      <p className="text-xl font-bold text-indigo-700 mt-2">{activeLoansCount}</p>
                      <span className="text-[11px] text-indigo-600 font-medium">قروض تحت التحصيل والخصم</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* ADVANCES SUBTAB TABLE */}
          {loansSubTab === "advances" && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 text-start">الموظف</th>
                    <th className="p-3 text-start">مبلغ السلفة</th>
                    <th className="p-3 text-start">شهر الخصم المستهدف</th>
                    <th className="p-3 text-start">السبب والملاحظات</th>
                    <th className="p-3 text-start">حالة السلفة والجدولة</th>
                    <th className="p-3 text-start">حالة الصرف</th>
                    <th className="p-3 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {advances.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        لا توجد سلف مسجلة حالياً.
                      </td>
                    </tr>
                  ) : (
                    advances.map((adv) => (
                      <tr key={adv.id} className="hover:bg-gray-50 transition-colors">
                        <td className="p-3 font-bold text-gray-900">
                          <div>
                            <span>{adv.Employee?.fullNameAr || adv.Employee?.fullName}</span>
                            <span className="text-xs text-gray-500 block font-normal">
                              كود: {adv.Employee?.code} {adv.Employee?.Department ? `• ${adv.Employee.Department.nameAr || adv.Employee.Department.name}` : ""}
                            </span>
                          </div>
                        </td>
                        <td className="p-3 font-extrabold text-blue-700">{adv.amount.toLocaleString()} ج.م</td>
                        <td className="p-3 font-semibold text-gray-800">
                          <span className="inline-flex items-center gap-1">
                            <Calendar size={13} className="text-gray-500" />
                            شهر {adv.deductMonth} / {adv.deductYear}
                          </span>
                        </td>
                        <td className="p-3 text-gray-600 max-w-xs truncate" title={adv.reason}>{adv.reason}</td>
                        <td className="p-3">
                          {adv.status === "PENDING" && (
                            <span className="px-2.5 py-1 rounded-md text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200 inline-flex items-center gap-1">
                              <Clock size={12} />
                              سجل قديم غير مصروف
                            </span>
                          )}
                          {adv.status === "APPROVED" && (
                            <span className="px-2.5 py-1 rounded-md text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200 inline-flex items-center gap-1">
                              <Clock size={12} />
                              نشطة (مجدولة للخصم بالمرتب)
                            </span>
                          )}
                          {adv.status === "REJECTED" && (
                            <span className="px-2.5 py-1 rounded-md text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">
                              ملغاة
                            </span>
                          )}
                          {adv.status === "COMPLETED" && (
                            <div className="flex flex-col gap-0.5">
                              <span className="px-2.5 py-1 rounded-md text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200 inline-flex items-center gap-1 w-fit">
                                <CheckCircle2 size={12} />
                                مسددة ومغلقة
                              </span>
                              <span className="text-[11px] text-gray-500">
                                {adv.payrollItemId ? "تم الخصم بمسير الراتب" : "تم السداد نقداً للخزينة"}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="p-3">
                          {adv.disbursedAt ? (
                            <span className="text-xs text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-flex items-center gap-1">
                              <CheckCircle2 size={11} />
                              تم الصرف ({new Date(adv.disbursedAt).toLocaleDateString("ar-EG")})
                            </span>
                          ) : (
                            <span className="text-xs text-gray-400 bg-gray-50 px-2 py-0.5 rounded border border-gray-200">
                              لم تُصرف بعد
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {adv.status === "PENDING" && (
                              <>
                                <button
                                  onClick={() => handleAdvanceAction(adv.id, "disburse")}
                                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-semibold shadow-2xs"
                                >
                                  تفعيل وصرف
                                </button>
                                <button
                                  onClick={() => handleAdvanceAction(adv.id, "cancel")}
                                  className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded text-xs font-semibold"
                                >
                                  إلغاء
                                </button>
                              </>
                            )}

                            {adv.status === "APPROVED" && (
                              <>
                                {!adv.disbursedAt && (
                                  <button
                                    onClick={() => handleAdvanceAction(adv.id, "disburse")}
                                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-semibold shadow-2xs"
                                  >
                                    صرف من الخزينة
                                  </button>
                                )}
                                <button
                                  onClick={() => handleRepayAdvance(adv)}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold inline-flex items-center gap-1 shadow-2xs"
                                  title="تسجيل سداد نقدي كاش وإغلاق السلفة دون خصمها من الراتب"
                                >
                                  <Wallet size={13} />
                                  سداد نقدي مباشر
                                </button>
                                {!adv.payrollItemId && (
                                  <button
                                    onClick={() => handleAdvanceAction(adv.id, "cancel")}
                                    className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded text-xs font-semibold"
                                  >
                                    إلغاء
                                  </button>
                                )}
                              </>
                            )}

                            {adv.status === "COMPLETED" && (
                              <span className="text-xs text-emerald-600 font-bold inline-flex items-center gap-1">
                                <CheckCircle2 size={14} />
                                مسددة بالكامل
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* LOANS SUBTAB TABLE */}
          {loansSubTab === "loans" && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 text-start">الموظف</th>
                    <th className="p-3 text-start">إجمالي القرض</th>
                    <th className="p-3 text-start">الأقساط (مسدد/إجمالي)</th>
                    <th className="p-3 text-start">المسدد حتى الآن</th>
                    <th className="p-3 text-start">المتبقي للتحصيل</th>
                    <th className="p-3 text-start">القسط الشهري</th>
                    <th className="p-3 text-start">القسط القادم المستحق</th>
                    <th className="p-3 text-start">حالة القرض</th>
                    <th className="p-3 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {loans.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-gray-500">
                        لا توجد قروض مسجلة حالياً. اضغط &quot;إنشاء قرض مجدول&quot; لجدولة أول قرض.
                      </td>
                    </tr>
                  ) : (
                    loans.map((loan) => {
                      const paidInstallments = loan.Installments?.filter((i) => i.status === "PAID") || [];
                      const pendingInstallments = loan.Installments?.filter((i) => i.status === "PENDING_PAY") || [];
                      const paidAmount = paidInstallments.reduce((sum, i) => sum + i.amount, 0);
                      const remainingAmount = pendingInstallments.reduce((sum, i) => sum + i.amount, 0);
                      const nextInst = pendingInstallments.sort((a, b) => a.installmentNo - b.installmentNo)[0];

                      return (
                        <tr key={loan.id} className="hover:bg-gray-50 transition-colors">
                          <td className="p-3 font-bold text-gray-900">
                            <div>
                              <span>{loan.Employee?.fullNameAr || loan.Employee?.fullName}</span>
                              <span className="text-xs text-gray-500 block font-normal">
                                كود: {loan.Employee?.code} {loan.Employee?.Department ? `• ${loan.Employee.Department.nameAr || loan.Employee.Department.name}` : ""}
                              </span>
                            </div>
                          </td>
                          <td className="p-3 font-extrabold text-blue-700">{loan.totalAmount.toLocaleString()} ج.م</td>
                          <td className="p-3 font-medium">
                            <span className="text-emerald-700 font-bold">{paidInstallments.length}</span> من {loan.installmentCount} قسط
                          </td>
                          <td className="p-3 font-semibold text-emerald-700">{paidAmount.toLocaleString()} ج.م</td>
                          <td className="p-3 font-bold text-amber-700">
                            {remainingAmount > 0 ? `${remainingAmount.toLocaleString()} ج.م` : <span className="text-emerald-600 font-bold">0 ج.م (خالص)</span>}
                          </td>
                          <td className="p-3 font-semibold text-gray-800">{loan.monthlyAmount.toLocaleString()} ج.م</td>
                          <td className="p-3">
                            {nextInst ? (
                              <div className="text-xs">
                                <span className="font-bold text-gray-800">قسط {nextInst.installmentNo} ({nextInst.amount.toLocaleString()} ج.م)</span>
                                <span className="text-gray-500 block text-[11px]">{new Date(nextInst.dueDate).toLocaleDateString("ar-EG")}</span>
                              </div>
                            ) : (
                              <span className="text-xs text-emerald-600 font-semibold">لا يوجد (مكتمل)</span>
                            )}
                          </td>
                          <td className="p-3">
                            {loan.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">سجل قديم غير مصروف</span>}
                            {loan.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">بانتظار الصرف</span>}
                            {loan.status === "DEDUCTING" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">تحت الخصم النشط</span>}
                            {loan.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-gray-100 text-gray-700 font-bold border border-gray-300">مسدد بالكامل</span>}
                            {loan.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">ملغى</span>}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5 flex-wrap">
                              <button
                                onClick={() => setSelectedLoanForInstallments(loan)}
                                className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded text-xs font-semibold flex items-center gap-1 shadow-2xs"
                                title="عرض جدول استحقاقات الأقساط"
                              >
                                <Calendar size={13} />
                                الأقساط
                              </button>

                              {(loan.status === "PENDING" || (loan.status === "APPROVED" && !loan.disbursedAt)) && (
                                <button
                                  onClick={() => handleLoanAction(loan.id, "disburse")}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-semibold"
                                >
                                  صرف من الخزينة
                                </button>
                              )}

                              {(loan.status === "DEDUCTING" || (loan.status === "APPROVED" && loan.disbursedAt)) && remainingAmount > 0 && (
                                <>
                                  <button
                                    onClick={() => handlePayNextInstallment(loan)}
                                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-bold inline-flex items-center gap-1 shadow-2xs"
                                    title="سداد القسط القادم نقداً الآن دون انتظار المرتب"
                                  >
                                    <DollarSign size={13} />
                                    سداد قسط
                                  </button>
                                  <button
                                    onClick={() => handleEarlyPayoffLoan(loan)}
                                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold inline-flex items-center gap-1 shadow-2xs"
                                    title="سداد كامل المبلغ المتبقي من القرض وإغلاقه"
                                  >
                                    <Wallet size={13} />
                                    سداد كامل القرض
                                  </button>
                                </>
                              )}

                              {loan.status !== "COMPLETED" && loan.status !== "REJECTED" && paidInstallments.length === 0 && (
                                <button
                                  onClick={() => handleLoanAction(loan.id, "cancel")}
                                  className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded text-xs font-semibold"
                                >
                                  إلغاء
                                </button>
                              )}

                              {loan.status === "COMPLETED" && (
                                <span className="text-xs text-emerald-600 font-bold inline-flex items-center gap-1">
                                  <CheckCircle2 size={14} />
                                  مسدد
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ───────────────────────────────────────────── */}
      {/* TAB 3: BONUSES & PENALTIES                    */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "bonuses" && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex bg-gray-100 p-1 rounded-lg gap-1 text-sm font-semibold">
              <button
                onClick={() => setBonusesSubTab("bonuses")}
                className={`px-4 py-2 rounded-md transition-all ${
                  bonusesSubTab === "bonuses" ? "bg-white text-blue-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                المكافآت والحوافز (Bonuses)
              </button>
              <button
                onClick={() => setBonusesSubTab("penalties")}
                className={`px-4 py-2 rounded-md transition-all ${
                  bonusesSubTab === "penalties" ? "bg-white text-blue-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                الخصومات والجزاءات الإدارية (Penalties)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <RefreshButton onRefresh={fetchBonusesAndPenalties} refreshing={loadingBonuses} />
              {bonusesSubTab === "bonuses" ? (
                <button
                  onClick={() => setShowBonusModal(true)}
                  className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
                >
                  <Plus size={16} />
                  إضافة مكافأة لموظف
                </button>
              ) : (
                <button
                  onClick={() => setShowPenaltyModal(true)}
                  className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
                >
                  <Plus size={16} />
                  تسجيل جزاء إداري
                </button>
              )}
            </div>
          </div>

          {/* BONUSES TABLE */}
          {bonusesSubTab === "bonuses" && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 text-start">الموظف</th>
                    <th className="p-3 text-start">عنوان المكافأة</th>
                    <th className="p-3 text-start">النوع / الحسبة</th>
                    <th className="p-3 text-start">المبلغ</th>
                    <th className="p-3 text-start">شهر التطبيق</th>
                    <th className="p-3 text-start">الحالة</th>
                    <th className="p-3 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {bonuses.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        لا توجد مكافآت مسجلة حالياً.
                      </td>
                    </tr>
                  ) : (
                    bonuses.map((b) => (
                      <tr key={b.id} className="hover:bg-gray-50">
                        <td className="p-3 font-bold text-gray-900">
                          {b.Employee?.fullNameAr || b.Employee?.fullName} ({b.Employee?.code})
                        </td>
                        <td className="p-3 font-semibold text-gray-800">{b.title}</td>
                        <td className="p-3 text-gray-600">
                          {b.calcType === "PERCENTAGE_OF_BASIC" ? `نسبة (${b.percentage}%) من الأساسي` : "مبلغ مقطوع"}
                        </td>
                        <td className="p-3 font-bold text-emerald-600">+{b.amount.toLocaleString()} ج.م</td>
                        <td className="p-3 font-medium">شهر {b.targetMonth} / {b.targetYear}</td>
                        <td className="p-3">
                          {b.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">سجل قديم</span>}
                          {b.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">نشطة للإدراج بالمسير</span>}
                          {b.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">تم الصرف بالمرتب</span>}
                          {b.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">ملغاة</span>}
                        </td>
                        <td className="p-3 text-center">
                          {(b.status === "PENDING" || b.status === "APPROVED") && (
                            <button
                              onClick={() => handleBonusAction(b.id, "cancel")}
                              className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded text-xs font-semibold"
                            >
                              إلغاء
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* PENALTIES TABLE */}
          {bonusesSubTab === "penalties" && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 text-start">الموظف</th>
                    <th className="p-3 text-start">نوع الجزاء / السبب</th>
                    <th className="p-3 text-start">الحسبة</th>
                    <th className="p-3 text-start">مبلغ الخصم</th>
                    <th className="p-3 text-start">شهر الخصم</th>
                    <th className="p-3 text-start">الحالة</th>
                    <th className="p-3 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {penalties.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        لا توجد جزاءات أو خصومات إدارية مسجلة حالياً.
                      </td>
                    </tr>
                  ) : (
                    penalties.map((p) => (
                      <tr key={p.id} className="hover:bg-gray-50">
                        <td className="p-3 font-bold text-gray-900">
                          {p.Employee?.fullNameAr || p.Employee?.fullName} ({p.Employee?.code})
                        </td>
                        <td className="p-3">
                          <p className="font-semibold text-gray-800">{p.title}</p>
                          <span className="text-xs text-gray-500">{p.reason}</span>
                        </td>
                        <td className="p-3 text-gray-600">
                          {p.calcType === "DAILY_RATE" ? `خصم (${p.deductionDays} يوم عمل)` : "مبلغ نقدي مباشر"}
                        </td>
                        <td className="p-3 font-bold text-rose-600">-{p.amount.toLocaleString()} ج.م</td>
                        <td className="p-3 font-medium">شهر {p.targetMonth} / {p.targetYear}</td>
                        <td className="p-3">
                          {p.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">سجل قديم</span>}
                          {p.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">نشط للخصم بالمسير</span>}
                          {p.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">تم الخصم بالمرتب</span>}
                          {p.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">ملغي</span>}
                        </td>
                        <td className="p-3 text-center">
                          {(p.status === "PENDING" || p.status === "APPROVED") && (
                            <button
                              onClick={() => handlePenaltyAction(p.id, "cancel")}
                              className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded text-xs font-semibold"
                            >
                              إلغاء
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ───────────────────────────────────────────── */}
      {/* TAB 4: HR SETTINGS & ACCOUNT MAPPING          */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "settings" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <Settings size={20} className="text-blue-600" />
                سياسات الموارد البشرية والربط مع شجرة الحسابات
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                جميع النسب والقيم ديناميكية ومحفوظة لكل شركة بدون أي هارد كود.
              </p>
            </div>
            <RefreshButton onRefresh={fetchSettings} refreshing={loadingSettings} />
          </div>

          {loadingSettings || !settings ? (
            <PrinterLoader label="جاري تحميل إعدادات وسياسات الشركة..." />
          ) : (
            <form onSubmit={handleSaveSettings} className="space-y-6">
              {/* Account Mapping Warning Banner if incomplete */}
              {mappingValidation && !mappingValidation.isValid && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
                  <AlertOctagon className="text-amber-600 shrink-0 mt-0.5" size={20} />
                  <div>
                    <h4 className="font-bold text-amber-900 text-sm">تنبيه الربط المحاسبي (مطلوب قبل قفل أي مسير):</h4>
                    <ul className="mt-1 list-disc list-inside text-xs text-amber-800 space-y-0.5">
                      {mappingValidation.missingAccounts.map((m: string, i: number) => (
                        <li key={i}>{m}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {/* Chart of Accounts Mapping Card */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <Building className="text-blue-600" size={18} />
                  ربط الحسابات المالية للرواتب (Chart of Accounts Mapping)
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب مصروف الرواتب والأجور (Debit) *
                    </label>
                    <select
                      value={settings.payrollExpenseAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, payrollExpenseAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب مستحقات الرواتب الدائنة (Credit) *
                    </label>
                    <select
                      value={settings.salariesPayableAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, salariesPayableAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب الخزينة / الصندوق الرئيسي (Treasury) *
                    </label>
                    <select
                      value={settings.treasuryAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, treasuryAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب سلف الموظفين (Advances Clearing) *
                    </label>
                    <select
                      value={settings.advancesAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, advancesAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب قروض الموظفين (Loans Clearing) *
                    </label>
                    <select
                      value={settings.loansAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, loansAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب الهيئة القومية للتأمينات (Social Insurance Authority) *
                    </label>
                    <select
                      value={settings.socialInsuranceAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, socialInsuranceAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      حساب مصلحة الضرائب / كسب العمل (Tax Authority) *
                    </label>
                    <select
                      value={settings.taxAuthorityAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, taxAuthorityAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">-- اختر الحساب من شجرة الحسابات --</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              {/* Work & Attendance Rules */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <Clock className="text-emerald-600" size={18} />
                  قواعد وساعات العمل والغياب والتأخير
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">عدد أيام الشهر المعياري</label>
                    <input
                      type="number"
                      value={settings.standardWorkingDays}
                      onChange={(e) => setSettings({ ...settings, standardWorkingDays: parseInt(e.target.value) || 30 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">ساعات العمل اليومية</label>
                    <input
                      type="number"
                      step="0.5"
                      value={settings.dailyWorkingHours}
                      onChange={(e) => setSettings({ ...settings, dailyWorkingHours: parseFloat(e.target.value) || 8 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">مضاعف خصم الغياب بدون إذن</label>
                    <input
                      type="number"
                      step="0.1"
                      value={settings.absenceDeductionMultiplier}
                      onChange={(e) => setSettings({ ...settings, absenceDeductionMultiplier: parseFloat(e.target.value) || 1 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                    <span className="text-[11px] text-gray-400">1.0 = يوم بيوم، 2.0 = يوم بيومين</span>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">دقائق سماح التأخير (Grace Min)</label>
                    <input
                      type="number"
                      value={settings.lateGraceMinutes}
                      onChange={(e) => setSettings({ ...settings, lateGraceMinutes: parseInt(e.target.value) || 0 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">مضاعف الإضافي النهاري</label>
                    <input
                      type="number"
                      step="0.1"
                      value={settings.overtimeWeekdayRate}
                      onChange={(e) => setSettings({ ...settings, overtimeWeekdayRate: parseFloat(e.target.value) || 1.5 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">مضاعف الإضافي للعطلات</label>
                    <input
                      type="number"
                      step="0.1"
                      value={settings.overtimeWeekendRate}
                      onChange={(e) => setSettings({ ...settings, overtimeWeekendRate: parseFloat(e.target.value) || 2.0 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Loans and Advances Caps */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <Coins className="text-amber-600" size={18} />
                  حدود وسقوف السلف والقروض
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">الحد الأقصى للسلفة (% من الراتب)</label>
                    <input
                      type="number"
                      value={settings.maxAdvancePercentOfSalary}
                      onChange={(e) => setSettings({ ...settings, maxAdvancePercentOfSalary: parseFloat(e.target.value) || 50 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">الحد الأقصى للقروض المتزامنة</label>
                    <input
                      type="number"
                      value={settings.maxActiveLoansPerEmployee}
                      onChange={(e) => setSettings({ ...settings, maxActiveLoansPerEmployee: parseInt(e.target.value) || 1 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">الحد الأقصى للقرض (مضاعف الراتب)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={settings.maxLoanSalaryMultiple}
                      onChange={(e) => setSettings({ ...settings, maxLoanSalaryMultiple: parseFloat(e.target.value) || 3 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Social Insurance and Income Tax */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <DollarSign className="text-blue-600" size={18} />
                  التأمينات الاجتماعية وضريبة كسب العمل
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">نسبة حصة العامل للتأمينات (%)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={settings.insuranceEmployeeRate}
                      onChange={(e) => setSettings({ ...settings, insuranceEmployeeRate: parseFloat(e.target.value) || 11 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">نسبة حصة الشركة للتأمينات (%)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={settings.insuranceCompanyRate}
                      onChange={(e) => setSettings({ ...settings, insuranceCompanyRate: parseFloat(e.target.value) || 18.75 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">الحد الأدنى للأجر التأميني</label>
                    <input
                      type="number"
                      value={settings.insuranceMinSalary}
                      onChange={(e) => setSettings({ ...settings, insuranceMinSalary: parseFloat(e.target.value) || 2000 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">الحد الأقصى للأجر التأميني</label>
                    <input
                      type="number"
                      value={settings.insuranceMaxSalary}
                      onChange={(e) => setSettings({ ...settings, insuranceMaxSalary: parseFloat(e.target.value) || 12600 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">الإعفاء الشخصي السنوي للضرائب (ج.م)</label>
                    <input
                      type="number"
                      value={settings.taxPersonalExemption}
                      onChange={(e) => setSettings({ ...settings, taxPersonalExemption: parseFloat(e.target.value) || 20000 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-3">
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg shadow-sm text-sm disabled:opacity-50"
                >
                  {savingSettings ? "جاري الحفظ..." : "حفظ السياسات والربط المحاسبي"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 1: CALCULATE PAYROLL RUN                */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showCalcModal}
        onClose={() => setShowCalcModal(false)}
        title="احتساب مسير رواتب شهري جديد"
      >
        <form onSubmit={handleCalculatePayroll} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">الشهر *</label>
              <select
                value={calcMonth}
                onChange={(e) => setCalcMonth(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    شهر {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">السنة *</label>
              <input
                type="number"
                value={calcYear}
                onChange={(e) => setCalcYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg text-xs text-blue-800 space-y-1">
            <p className="font-bold flex items-center gap-1">
              <CheckCircle2 size={14} />
              سيقوم النظام آلياً بـ:
            </p>
            <p>1. قراءة سجلات الحضور والبصمات لحساب ساعات العمل والإضافي والغياب والتأخير.</p>
            <p>2. إدراج كافة أقساط القروض المستحقة في هذا الشهر وخصمها من المرتب.</p>
            <p>3. إدراج السلف المعتمدة المجدول خصمها في هذا الشهر.</p>
            <p>4. إضافة الحوافز المعتمدة واستقطاع الجزاءات الإدارية الصادرة.</p>
            <p>5. احتساب حصص التأمينات الاجتماعية وضريبة كسب العمل.</p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowCalcModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isPending}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {isPending ? "جاري الحساب..." : "بدء الاحتساب"}
            </button>
          </div>
        </form>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 2: VIEW PAYROLL RUN DETAILS (PAYSLIPS) */}
      {/* ───────────────────────────────────────────── */}
      {selectedRunDetails && (
        <FormModal
          open={true}
          onClose={() => setSelectedRunDetails(null)}
          title={`مفردات مسير رواتب شهر ${selectedRunDetails.Period?.month} / ${selectedRunDetails.Period?.year}`}
        >
          <div className="space-y-4 max-h-[75vh] overflow-y-auto p-1">
            {/* Run summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-gray-50 p-3 rounded-xl border border-gray-200 text-xs">
              <div>
                <span className="text-gray-500">إجمالي الأجور:</span>
                <p className="font-extrabold text-emerald-600 text-sm">{selectedRunDetails.totalGross.toLocaleString()} ج.م</p>
              </div>
              <div>
                <span className="text-gray-500">إجمالي الاستقطاعات:</span>
                <p className="font-extrabold text-rose-600 text-sm">{selectedRunDetails.totalDeductions.toLocaleString()} ج.م</p>
              </div>
              <div>
                <span className="text-gray-500">صافي المستحق:</span>
                <p className="font-extrabold text-blue-700 text-sm">{selectedRunDetails.totalNet.toLocaleString()} ج.م</p>
              </div>
              <div>
                <span className="text-gray-500">الحالة:</span>
                <p className="font-bold text-gray-800 text-sm">{selectedRunDetails.status}</p>
              </div>
            </div>

            {/* Items Table */}
            <div className="border border-gray-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs min-w-[840px]">
                <thead className="bg-gray-100 text-gray-700 border-b">
                  <tr>
                    <th className="p-2 text-start">الموظف</th>
                    <th className="p-2 text-start">الأساسي</th>
                    <th className="p-2 text-start">البدلات</th>
                    <th className="p-2 text-start">الإضافي</th>
                    <th className="p-2 text-start">الحوافز</th>
                    <th className="p-2 text-start">غياب/تأخير</th>
                    <th className="p-2 text-start">جزاءات</th>
                    <th className="p-2 text-start">سلف/أقساط</th>
                    <th className="p-2 text-start">تأمينات</th>
                    <th className="p-2 text-start">ضرائب</th>
                    <th className="p-2 text-start">الصافي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {selectedRunDetails.Items?.map((item) => (
                    <tr key={item.id} className="hover:bg-gray-50">
                      <td className="p-2 font-bold text-gray-900">
                        {item.Employee?.fullNameAr || item.Employee?.fullName}
                        <span className="block text-[10px] text-gray-400">{item.Employee?.code}</span>
                      </td>
                      <td className="p-2 font-medium">{item.basicSalary.toLocaleString()}</td>
                      <td className="p-2 text-emerald-600">+{item.allowancesAmount.toLocaleString()}</td>
                      <td className="p-2 text-emerald-600">+{item.overtimeAmount.toLocaleString()}</td>
                      <td className="p-2 text-emerald-600 font-bold">+{item.bonusesAmount.toLocaleString()}</td>
                      <td className="p-2 text-rose-600">-{(item.absenceAmount + item.lateAmount).toLocaleString()}</td>
                      <td className="p-2 text-rose-600 font-bold">-{item.penaltiesAmount.toLocaleString()}</td>
                      <td className="p-2 text-rose-600 font-bold">-{(item.advancesAmount + item.loansAmount).toLocaleString()}</td>
                      <td className="p-2 text-gray-600">-{item.employeeInsuranceAmount.toLocaleString()}</td>
                      <td className="p-2 text-gray-600">-{item.taxAmount.toLocaleString()}</td>
                      <td className="p-2 font-black text-blue-700 text-sm">{item.netSalary.toLocaleString()} ج.م</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setSelectedRunDetails(null)}
                className="px-4 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg text-xs font-semibold"
              >
                إغلاق
              </button>
            </div>
          </div>
        </FormModal>
      )}

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 3: REQUEST ADVANCE                      */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showAdvanceModal}
        onClose={() => {
          setShowAdvanceModal(false);
          setRuleWarn(null);
          advRequestIdRef.current = null;
        }}
        title="تسجيل وصرف سلفة موظف مباشرة"
      >
        <form onSubmit={(e) => handleRequestAdvance(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "advance" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleRequestAdvance(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">الموظف *</label>
            <SearchableSelect
              value={advEmployeeId}
              onChange={(empId) => {
                setAdvEmployeeId(empId);
                setAdvTreasuryId(pickDefaultTreasuryId(empId));
              }}
              options={employeeSelectOptions}
              placeholder="-- اختر الموظف --"
              searchPlaceholder="ابحث باسم الموظف أو الكود..."
              required
            />
          </div>

          {advTreasuryOptions.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">الخزينة المصروف منها *</label>
              <select
                value={advTreasuryId}
                onChange={(e) => setAdvTreasuryId(e.target.value)}
                className="w-full border rounded-lg p-2.5 text-sm bg-white"
              >
                <option value="">الخزينة الافتراضية للشركة</option>
                {advTreasuryOptions.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name} ({tr.currentBalance.toLocaleString()} ج.م)
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-gray-500 mt-1">
                يُسمح بالصرف حتى لو كان رصيد الخزينة غير كافٍ (يصبح بالسالب).
              </p>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">مبلغ السلفة (ج.م) *</label>
            <input
              type="number"
              step="0.01"
              value={advAmount}
              onChange={(e) => setAdvAmount(e.target.value)}
              required
              placeholder="مثال: 1500"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
            {(() => {
              const emp = employees.find((e) => e.id === advEmployeeId);
              const pct = settings?.maxAdvancePercentOfSalary;
              if (!emp || !pct) return null;
              const max = (emp.baseSalary * pct) / 100;
              return (
                <p className="text-[11px] text-gray-500 mt-1">
                  الحد الأقصى المسموح: {max.toLocaleString()} ج.م ({pct}% من الراتب الأساسي)
                </p>
              );
            })()}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">شهر الخصم من المرتب *</label>
              <SearchableSelect
                value={String(advMonth)}
                onChange={(v) => setAdvMonth(parseInt(v))}
                options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `شهر ${i + 1}` }))}
                placeholder="الشهر"
                searchPlaceholder="ابحث..."
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">سنة الخصم *</label>
              <input
                type="number"
                value={advYear}
                onChange={(e) => setAdvYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">سبب طلب السلفة</label>
            <input
              type="text"
              value={advReason}
              onChange={(e) => setAdvReason(e.target.value)}
              placeholder="مثال: ظروف شخصية طارئة"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowAdvanceModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? "جاري الحفظ والصرف..." : "تسجيل وصرف السلفة"}
            </button>
          </div>
        </form>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 4: CREATE SCHEDULED LOAN                */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showLoanModal}
        onClose={() => {
          setShowLoanModal(false);
          setRuleWarn(null);
          loanRequestIdRef.current = null;
        }}
        title="إنشاء وصرف قرض مجدول مباشرة"
      >
        <form onSubmit={(e) => handleCreateLoan(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "loan" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleCreateLoan(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">الموظف *</label>
            <SearchableSelect
              value={loanEmployeeId}
              onChange={(empId) => {
                setLoanEmployeeId(empId);
                setLoanTreasuryId(pickDefaultTreasuryId(empId));
              }}
              options={employeeSelectOptions}
              placeholder="-- اختر الموظف --"
              searchPlaceholder="ابحث باسم الموظف أو الكود..."
              required
            />
          </div>

          {loanTreasuryOptions.length > 0 && (
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">الخزينة المصروف منها *</label>
              <select
                value={loanTreasuryId}
                onChange={(e) => setLoanTreasuryId(e.target.value)}
                className="w-full border rounded-lg p-2.5 text-sm bg-white"
              >
                <option value="">الخزينة الافتراضية للشركة</option>
                {loanTreasuryOptions.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {tr.name} ({tr.currentBalance.toLocaleString()} ج.م)
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-gray-500 mt-1">
                يُصرف القرض فوراً من الخزينة ويُسمح بالرصيد السالب عند الحاجة.
              </p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">إجمالي مبلغ القرض (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                value={loanAmount}
                onChange={(e) => setLoanAmount(e.target.value)}
                required
                placeholder="مثال: 12000"
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">عدد الأقساط الشهرية *</label>
              <input
                type="number"
                min="1"
                max="60"
                value={loanCount}
                onChange={(e) => setLoanCount(e.target.value)}
                required
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          {loanAmount && loanCount && Number(loanCount) > 0 && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 flex items-center justify-between">
              <span>القسط الشهري المتوقع:</span>
              <span className="font-extrabold text-sm">
                {(parseFloat(loanAmount) / parseInt(loanCount)).toFixed(2)} ج.م / شهر
              </span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">تاريخ استحقاق أول قسط *</label>
            <input
              type="date"
              value={loanStartDate}
              onChange={(e) => setLoanStartDate(e.target.value)}
              required
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">السبب / الملاحظات</label>
            <input
              type="text"
              value={loanReason}
              onChange={(e) => setLoanReason(e.target.value)}
              placeholder="مثال: قرض زواج / تجهيز"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowLoanModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? "جاري الإنشاء والصرف..." : "إنشاء وصرف القرض"}
            </button>
          </div>
        </form>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 5: VIEW LOAN INSTALLMENTS SCHEDULE      */}
      {/* ───────────────────────────────────────────── */}
      {selectedLoanForInstallments && (() => {
        const paidInstallments = selectedLoanForInstallments.Installments?.filter((i) => i.status === "PAID") || [];
        const pendingInstallments = selectedLoanForInstallments.Installments?.filter((i) => i.status === "PENDING_PAY") || [];
        const paidSum = paidInstallments.reduce((sum, i) => sum + i.amount, 0);
        const remainingSum = pendingInstallments.reduce((sum, i) => sum + i.amount, 0);

        return (
          <FormModal
            open={true}
            onClose={() => setSelectedLoanForInstallments(null)}
            title={`جدول أقساط وسداد قرض: ${selectedLoanForInstallments.Employee?.fullNameAr || selectedLoanForInstallments.Employee?.fullName}`}
          >
            <div className="space-y-4 max-h-[75vh] overflow-y-auto p-1">
              {/* TOP SUMMARY CARDS */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-gray-50 p-2.5 rounded-lg border border-gray-200">
                  <span className="text-gray-500 block text-[11px]">إجمالي القرض</span>
                  <span className="font-extrabold text-blue-700 text-sm">
                    {selectedLoanForInstallments.totalAmount.toLocaleString()} ج.م
                  </span>
                </div>
                <div className="bg-gray-50 p-2.5 rounded-lg border border-gray-200">
                  <span className="text-gray-500 block text-[11px]">عدد الأقساط</span>
                  <span className="font-bold text-gray-800 text-sm">
                    {paidInstallments.length} / {selectedLoanForInstallments.installmentCount}
                  </span>
                </div>
                <div className="bg-emerald-50/70 p-2.5 rounded-lg border border-emerald-200">
                  <span className="text-emerald-700 block text-[11px] font-semibold">المسدد حتى الآن</span>
                  <span className="font-extrabold text-emerald-800 text-sm">
                    {paidSum.toLocaleString()} ج.م
                  </span>
                </div>
                <div className="bg-amber-50/70 p-2.5 rounded-lg border border-amber-200">
                  <span className="text-amber-700 block text-[11px] font-semibold">المتبقي للتحصيل</span>
                  <span className="font-extrabold text-amber-800 text-sm">
                    {remainingSum.toLocaleString()} ج.م
                  </span>
                </div>
              </div>

              {/* EARLY PAYOFF ACTION BANNER */}
              {remainingSum > 0 && (
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 p-3 rounded-xl shadow-2xs">
                  <div>
                    <h5 className="font-bold text-xs text-emerald-900 flex items-center gap-1.5">
                      <Wallet size={15} className="text-emerald-600" />
                      سداد كامل المبلغ المتبقي نقداً
                    </h5>
                    <p className="text-[11px] text-emerald-700 mt-0.5 leading-relaxed">
                      يمكنك سداد جميع الأقساط المتبقية ({pendingInstallments.length} قسط بمجموع {remainingSum.toLocaleString()} ج.م) دفعة واحدة نقداً وإغلاق القرض نهائياً.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEarlyPayoffLoan(selectedLoanForInstallments)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors shrink-0"
                  >
                    <CheckCircle2 size={15} />
                    سداد كامل المتبقي ({remainingSum.toLocaleString()} ج.م)
                  </button>
                </div>
              )}

              {/* INSTALLMENTS TABLE */}
              <div className="border border-gray-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-gray-100 border-b border-gray-200">
                    <tr>
                      <th className="p-2.5 text-start">#</th>
                      <th className="p-2.5 text-start">تاريخ الاستحقاق</th>
                      <th className="p-2.5 text-start">مبلغ القسط</th>
                      <th className="p-2.5 text-start">حالة وطريقة السداد</th>
                      <th className="p-2.5 text-center">إجراءات القسط</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {selectedLoanForInstallments.Installments?.map((inst) => (
                      <tr key={inst.id} className="hover:bg-gray-50 transition-colors">
                        <td className="p-2.5 font-bold text-gray-800">قسط {inst.installmentNo}</td>
                        <td className="p-2.5 text-gray-700">
                          {new Date(inst.dueDate).toLocaleDateString("ar-EG")}
                        </td>
                        <td className="p-2.5 font-extrabold text-blue-700">{inst.amount.toLocaleString()} ج.م</td>
                        <td className="p-2.5">
                          {inst.status === "PENDING_PAY" && (
                            <span className="px-2 py-0.5 rounded text-[11px] bg-amber-50 text-amber-700 font-bold border border-amber-200 inline-flex items-center gap-1">
                              <Clock size={11} />
                              بانتظار الخصم بالمرتب
                            </span>
                          )}
                          {inst.status === "PAID" && (
                            <span className="px-2 py-0.5 rounded text-[11px] bg-emerald-50 text-emerald-700 font-bold border border-emerald-200 inline-flex items-center gap-1">
                              <CheckCircle2 size={11} />
                              {inst.payrollItemId
                                ? `مسدد بمسير الراتب (شهر ${inst.paidMonth || ""}/${inst.paidYear || ""})`
                                : `مسدد نقداً (${inst.paidDate ? new Date(inst.paidDate).toLocaleDateString("ar-EG") : "مباشر"})`}
                            </span>
                          )}
                          {inst.status === "POSTPONED" && (
                            <span className="px-2 py-0.5 rounded text-[11px] bg-purple-50 text-purple-700 font-bold border border-purple-200">
                              مؤجل: {inst.postponedReason || "بطلب الإدارة"}
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-center">
                          {inst.status === "PENDING_PAY" && (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleEarlyPayoffInstallment(inst.id)}
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-bold shadow-2xs inline-flex items-center gap-1"
                                title="تسجيل سداد نقدي كاش لهذا القسط الآن"
                              >
                                <DollarSign size={12} />
                                سداد نقدي الآن
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPostponeInstallmentId(inst.id);
                                  setShowPostponeModal(true);
                                }}
                                className="px-2.5 py-1 bg-purple-50 hover:bg-purple-100 text-purple-700 rounded text-[11px] font-bold border border-purple-200"
                                title="تأجيل القسط وترحيله لنهاية الجدول"
                              >
                                تأجيل
                              </button>
                            </div>
                          )}
                          {inst.status === "PAID" && (
                            <span className="text-emerald-600 font-bold text-xs inline-flex items-center gap-1">
                              <CheckCircle2 size={13} />
                              مسدد
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedLoanForInstallments(null)}
                  className="px-4 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg text-xs font-semibold"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </FormModal>
        );
      })()}
      {/* ───────────────────────────────────────────── */}
      {/* MODAL 6: POSTPONE INSTALLMENT                 */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showPostponeModal}
        onClose={() => setShowPostponeModal(false)}
        title="تأجيل قسط القرض وإعادة الجدولة"
      >
        <form onSubmit={handlePostponeInstallment} className="space-y-4">
          <p className="text-xs text-gray-600">
            سيتم وسم هذا القسط كمؤجل (POSTPONED)، وإضافة قسط جديد بنفس القيمة في نهاية جدول القرض تلقائياً دون اختلال إجمالي القرض.
          </p>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">سبب التأجيل *</label>
            <input
              type="text"
              value={postponeReason}
              onChange={(e) => setPostponeReason(e.target.value)}
              required
              placeholder="مثال: بناء على طلب الموظف لظروف عائلية"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowPostponeModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              تأكيد التأجيل وإضافة القسط البديل
            </button>
          </div>
        </form>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 7: ADD BONUS MODAL                      */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showBonusModal}
        onClose={() => { setShowBonusModal(false); setRuleWarn(null); }}
        title="إضافة مكافأة أو حافز لموظف"
      >
        <form onSubmit={(e) => handleCreateBonus(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "bonus" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleCreateBonus(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">الموظف *</label>
            <SearchableSelect
              value={bonusEmployeeId}
              onChange={setBonusEmployeeId}
              options={employeeSelectOptions}
              placeholder="-- اختر الموظف --"
              searchPlaceholder="ابحث باسم الموظف أو الكود..."
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">عنوان المكافأة / البند *</label>
            <input
              type="text"
              value={bonusTitle}
              onChange={(e) => setBonusTitle(e.target.value)}
              required
              placeholder="مثال: حافز إنتاج وتميز / مكافأة مبيعات"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">طريقة الاحتساب *</label>
              <select
                value={bonusCalcType}
                onChange={(e) => setBonusCalcType(e.target.value as BonusCalcType)}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="FIXED_AMOUNT">مبلغ مالي ثابت (ج.م)</option>
                <option value="PERCENTAGE_OF_BASIC">نسبة مئوية من الراتب الأساسي (%)</option>
              </select>
            </div>
            <div>
              {bonusCalcType === "FIXED_AMOUNT" ? (
                <>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">المبلغ (ج.م) *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={bonusAmount}
                    onChange={(e) => setBonusAmount(e.target.value)}
                    required
                    placeholder="مثال: 500"
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              ) : (
                <>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">النسبة المئوية (%) *</label>
                  <input
                    type="number"
                    step="0.1"
                    value={bonusPercentage}
                    onChange={(e) => setBonusPercentage(e.target.value)}
                    required
                    placeholder="مثال: 10"
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">شهر الصرف *</label>
              <select
                value={bonusMonth}
                onChange={(e) => setBonusMonth(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    شهر {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">السنة *</label>
              <input
                type="number"
                value={bonusYear}
                onChange={(e) => setBonusYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">ملاحظات / سبب الصرف</label>
            <input
              type="text"
              value={bonusReason}
              onChange={(e) => setBonusReason(e.target.value)}
              placeholder="مثال: إنجاز أعمال صيانة استثنائية"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowBonusModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? "جاري الحفظ..." : "تسجيل المكافأة"}
            </button>
          </div>
        </form>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 8: ADD PENALTY MODAL                    */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showPenaltyModal}
        onClose={() => { setShowPenaltyModal(false); setRuleWarn(null); }}
        title="تسجيل جزاء أو خصم إداري لموظف"
      >
        <form onSubmit={(e) => handleCreatePenalty(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "penalty" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleCreatePenalty(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">الموظف *</label>
            <SearchableSelect
              value={penaltyEmployeeId}
              onChange={setPenaltyEmployeeId}
              options={employeeSelectOptions}
              placeholder="-- اختر الموظف --"
              searchPlaceholder="ابحث باسم الموظف أو الكود..."
              required
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">عنوان الجزاء *</label>
            <input
              type="text"
              value={penaltyTitle}
              onChange={(e) => setPenaltyTitle(e.target.value)}
              required
              placeholder="مثال: خصم يوم جزاء إداري / إهمال في فحص ماكينة"
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">طريقة الخصم *</label>
              <select
                value={penaltyCalcType}
                onChange={(e) => setPenaltyCalcType(e.target.value as PenaltyCalcType)}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="DAILY_RATE">خصم عدد أيام عمل</option>
                <option value="FIXED_AMOUNT">مبلغ نقدي مباشر (ج.م)</option>
              </select>
            </div>
            <div>
              {penaltyCalcType === "DAILY_RATE" ? (
                <>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">عدد الأيام المخصومة *</label>
                  <input
                    type="number"
                    step="0.25"
                    min="0.25"
                    value={penaltyDays}
                    onChange={(e) => setPenaltyDays(e.target.value)}
                    required
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              ) : (
                <>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">المبلغ المخصوم (ج.م) *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={penaltyAmount}
                    onChange={(e) => setPenaltyAmount(e.target.value)}
                    required
                    placeholder="مثال: 300"
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">شهر الخصم *</label>
              <select
                value={penaltyMonth}
                onChange={(e) => setPenaltyMonth(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    شهر {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">السنة *</label>
              <input
                type="number"
                value={penaltyYear}
                onChange={(e) => setPenaltyYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">سبب الجزاء الإداري *</label>
            <textarea
              value={penaltyReason}
              onChange={(e) => setPenaltyReason(e.target.value)}
              required
              rows={2}
              placeholder="اكتب تفاصيل المخالفة والسبب الإداري للخصم..."
              className="w-full border rounded-lg p-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowPenaltyModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? "جاري الحفظ..." : "تسجيل الجزاء"}
            </button>
          </div>
        </form>
      </FormModal>
    </div>
  );
}
