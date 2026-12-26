"use client";

import { payrollCalcGuardKey } from "@/lib/hr/payroll-calc-guard";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import { errorMessage } from "@/lib/prisma-errors";
import { formatEgyptDateISO, getEgyptMonth, getEgyptYear } from "@/lib/datetime";

/** Money the way the payroll screen prints it: two decimals, Arabic digits. */
const money = (value: number | string | null | undefined) => formatNumberAr(Number(value ?? 0));
import Pagination from "@/components/Pagination";
import FormModal from "@/components/FormModal";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import RuleWarningBanner from "@/components/RuleWarningBanner";
import SearchableSelect from "@/components/SearchableSelect";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import { usePermissions } from "@/components/PermissionsProvider";
import { useConfirm, useReasonConfirm, useToast } from "@/components/UIProvider";
import { askOverdraftAcceptance, isInsufficientFunds } from "@/lib/treasury-overdraft-client";
import { treasuryOptionLabel } from "@/lib/treasury-option-label";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import { printHtmlDocument } from "@/lib/print-document";
import {
  buildPayrollPrintHtml,
  type HREmployeeRef,
  type PayrollCompanyRef,
  type PayrollItem,
  type PayrollPeriod,
  type PayrollRunDetail,
} from "@/lib/payroll-print";
import {
  printDate,
  printLabels,
  printInteger,
  printNumber,
  printPeriod,
  printText,
  renderPrintDocuments,
  type PrintCell,
  type PrintColumn,
  type PrintDocumentInput,
  type PrintLang,
} from "@/lib/print-layout";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import {
  canApprovePayrollRun, canLockPayrollRun,
  effectivePayrollStatus,
  isPayrollMonthUnfinished,
  latestPeriodEmployeeCount,
  payrollStatusLabel,
  sumCalculatedPayrollNet,
  sumDisbursedPayrollNet,
} from "@/lib/payroll-status";
import { submitAdvanceRequest, type FetchLike } from "@/lib/hr/advance-submit";
import { formatNumberAr, formatNumberByLocale, signPrefixAr } from "@/lib/format-number";
import RowAction from "@/components/RowAction";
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
  Printer,
  Pencil,
  Trash2,
  XCircle,
  Search,
} from "lucide-react";
import DateField from "@/components/DateField";
import { useSessionUser } from "@/components/SessionUserProvider";
import { useSaveOnce } from "@/lib/use-save-once";

// ─────────────────────────────────────────────
// Shapes returned by the HR APIs this page reads.
// Declared here because the screen renders every field the endpoints send;
// `any` would let a renamed column render `undefined` instead of failing the
// type check. Date columns arrive as ISO strings because they cross JSON.
// ─────────────────────────────────────────────
type BonusCalcType = "FIXED_AMOUNT" | "PERCENTAGE_OF_BASIC";
type PenaltyCalcType = "FIXED_AMOUNT" | "DAILY_RATE";

interface HRDepartmentRef {
  name: string;
  nameAr: string | null;
}

/** GET /api/hr/payroll -> `include: { Period: true, _count: { Items: true } }` */
interface PayrollRun {
  id: string;
  companyId: string;
  scopeKey?: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  employeeCount: number;
  calculatedAt: string | null;
  createdAt: string;
  totalPaid?: number;
  disbursedAt?: string | null;
  /** The accrual entry this run posted. A run that has one is posted. */
  journalEntryId?: string | null;
  /** What actually left the treasury for this sheet, read from the vouchers. */
  paidFromTreasury?: number;
  payoutVouchers?: { id: string; voucherNumber: string | null; amount: number; date: string }[];
  disbursementMethod?: string | null;
  Period: PayrollPeriod;
  Company?: PayrollCompanyRef | null;
  _count: { Items: number };
}


interface AdvanceTreasuryTx {
  id: string;
  voucherNumber: string;
  direction: string;
  voucherType: string;
  amount: number;
  status: string;
  transactionDate: string;
  balanceAfter: number | null;
  description: string;
  treasuryId: string;
  reversedTransactionId?: string | null;
  treasury?: { id: string; name: string; type: string } | null;
}

interface Advance {
  id: string;
  companyId?: string;
  employeeId: string;
  amount: number;
  status: string;
  requestDate?: string | null;
  deductMonth: number | null;
  deductYear: number | null;
  reason: string;
  approvedAt: string | null;
  disbursedAt: string | null;
  disbursementMethod: string | null;
  treasuryAccountId?: string | null;
  payrollItemId: string | null;
  createdAt: string;
  Employee: HREmployeeRef & {
    companyId?: string;
    Department: HRDepartmentRef | null;
    JobTitle?: { title: string; titleAr: string | null } | null;
  };
  Company?: { id: string; name: string; nameAr: string | null } | null;
  PayrollItem?: {
    id: string;
    payrollRunId: string;
    PayrollRun?: { id: string; Period?: { month: number; year: number } | null } | null;
  } | null;
  treasuryTransactions?: AdvanceTreasuryTx[];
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
  payrollItemId?: string | null;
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
  payrollItemId?: string | null;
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
/**
 * The payroll sheet, on the shared print layout.
 *
 * One document per run, all of them in one file: a company's sheet is a
 * document a manager signs, so two companies never share a page or a header.
 * The company block comes from the run's own company record.
 */

export default function ComprehensivePayrollPage() {
  const { user } = useSessionUser();
  const { dir, locale, t } = useI18n();
  const confirmAction = useConfirm();
  const { canAct } = usePermissions();
  const canDeleteRun = canAct("hrPayroll", "delete");
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const askReason = useReasonConfirm();
  // The calculation used to run inside startTransition and the button was
  // disabled by its isPending: the flag could stay true (or the confirm could
  // come back false) and the button then did nothing at all — no request, no
  // message, no run. The state is now set and cleared around the request.
  const [calculating, setCalculating] = useState(false);

  // Active top-level subtab
  const [activeTab, setActiveTab] = useState<"runs" | "loans" | "bonuses" | "settings">("runs");

  // ─────────────────────────────────────────────
  // 1. PAYROLL RUNS STATE
  // ─────────────────────────────────────────────
  const [runs, setRuns] = useState<PayrollRun[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(true);
  const [runsPage, setRunsPage] = useState(1);
  const PAGE_SIZE = 25;

  const [selectedRunDetails, setSelectedRunDetails] = useState<PayrollRunDetail | null>(null);
  const [printCompanyId, setPrintCompanyId] = useState<string>("__current__");
  const [printingPayroll, setPrintingPayroll] = useState(false);
  const [showCalcModal, setShowCalcModal] = useState(false);
  // Off-cycle (استثنائي) run: scope picker, preview, then confirm.
  const [showOffCycle, setShowOffCycle] = useState(false);
  const [ocMonth, setOcMonth] = useState<number>(getEgyptMonth());
  const [ocYear, setOcYear] = useState<number>(getEgyptYear());
  const [ocType, setOcType] = useState<"EMP" | "DEPT">("EMP");
  const [ocTargetId, setOcTargetId] = useState("");
  const [ocCompanyId, setOcCompanyId] = useState("");
  const [ocDepartments, setOcDepartments] = useState<Array<{ id: string; name: string; employees: number }>>([]);
  const [ocPreview, setOcPreview] = useState<{ included: Employee[]; excluded: Employee[] } | null>(null);
  const [ocBusy, setOcBusy] = useState(false);
  const [calcMonth, setCalcMonth] = useState<number>(getEgyptMonth());
  const [calcYear, setCalcYear] = useState<number>(getEgyptYear());
  const [calcScopeType, setCalcScopeType] = useState<"MONTHLY" | "DEPT" | "EMP">("MONTHLY");
  const [calcScopeId, setCalcScopeId] = useState<string>("");
  // The run belongs to one company. A group-level user picks it here; otherwise
  // the dialog picks the chosen employee's company, which is what the employee
  // whose company differs from the run's company was missing.
  const [calcCompanyId, setCalcCompanyId] = useState<string>("");
  const [companyOptions, setCompanyOptions] = useState<Array<{ id: string; name: string; nameAr: string | null }>>([]);
  const treasuryOwnerNames = useMemo(
    () => new Map(companyOptions.map((c) => [c.id, c.nameAr || c.name])),
    [companyOptions],
  );
  const [departments, setDepartments] = useState<Array<{ id: string; name: string; nameAr?: string | null }>>([]);

  // ─────────────────────────────────────────────
  // 2. ADVANCES STATE
  // ─────────────────────────────────────────────
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [loadingAdvances, setLoadingAdvances] = useState(false);
  const [advSearch, setAdvSearch] = useState("");
  const [advStatusFilter, setAdvStatusFilter] = useState<string>("ALL");
  const [advPage, setAdvPage] = useState(1);
  const [selectedAdvanceDetails, setSelectedAdvanceDetails] = useState<Advance | null>(null);

  const [ruleWarn, setRuleWarn] = useState<{ kind: "advance" | "bonus" | "penalty"; messages: string[] } | null>(null);
  const [ruleBusy, setRuleBusy] = useState(false);
  const [showAdvanceModal, setShowAdvanceModal] = useState(false);
  const [advEmployeeId, setAdvEmployeeId] = useState("");
  const [advTreasuryId, setAdvTreasuryId] = useState("");
  const [advAmount, setAdvAmount] = useState("");
  const [advMonth, setAdvMonth] = useState<number>(getEgyptMonth());
  const [advYear, setAdvYear] = useState<number>(getEgyptYear());
  const [advRequestDate, setAdvRequestDate] = useState<string>(formatEgyptDateISO(new Date()));
  const [advReason, setAdvReason] = useState("");
  const [editingAdvanceId, setEditingAdvanceId] = useState<string | null>(null);

  const advRequestIdRef = useRef<string | null>(null);
  const bonusRequestIdRef = useRef<string | null>(null);
  const penaltyRequestIdRef = useRef<string | null>(null);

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
  // HR settings are per company, and the API refuses a call without one. The
  // tab used to fetch without it, get a 400, and sit on its loader forever — so
  // the account mapping could never be set from the screen at all.
  const [settingsCompanyId, setSettingsCompanyId] = useState("");
  const [settingsCompanies, setSettingsCompanies] = useState<Array<{ id: string; nameAr?: string | null; name?: string }>>([]);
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
          label: t("ui.p1P2BasicP3Egp", { p1: emp.code, p2: emp.fullNameAr || emp.fullName, p3: formatNumberAr(emp.baseSalary || 0) }),
        })),
    [employees],
  );

  const offCycleEmployeeOptions = useMemo(() => {
    if (!ocCompanyId) return employeeSelectOptions;
    const companyEmployeeIds = new Set(employees.filter((emp) => emp.companyId === ocCompanyId).map((emp) => emp.id));
    return employeeSelectOptions.filter((option) => companyEmployeeIds.has(option.value));
  }, [employees, employeeSelectOptions, ocCompanyId]);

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

  const filteredAdvances = useMemo(() => {
    const q = advSearch.trim().toLowerCase();
    return advances.filter((adv) => {
      if (advStatusFilter !== "ALL" && adv.status !== advStatusFilter) return false;
      if (!q) return true;
      const empNameAr = adv.Employee?.fullNameAr?.toLowerCase() || "";
      const empName = adv.Employee?.fullName?.toLowerCase() || "";
      const empCode = adv.Employee?.code?.toLowerCase() || "";
      const reason = adv.reason?.toLowerCase() || "";
      return empNameAr.includes(q) || empName.includes(q) || empCode.includes(q) || reason.includes(q);
    });
  }, [advances, advSearch, advStatusFilter]);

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
      toastError(t("ui.failedToLoadThePayroll"));
    } finally {
      setLoadingRuns(false);
    }
  }, [toastError]);

  // Refetches behind the spinner, after a mutation or a tab switch.
  const reloadRuns = () => fetchRuns(true);

  const fetchAdvances = useCallback(async () => {
    try {
      setLoadingAdvances(true);
      const [advRes, trRes] = await Promise.all([
        fetch("/api/hr/advances", { cache: "no-store" }),
        fetch("/api/treasury?includeShared=true", { cache: "no-store" }),
      ]);
      if (advRes.ok) setAdvances(await advRes.json());
      if (trRes.ok) {
        const trData = await trRes.json();
        if (Array.isArray(trData)) setTreasuries(trData);
      }
    } catch {
      toastError(t("ui.failedToLoadTheAdvance"));
    } finally {
      setLoadingAdvances(false);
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
      toastError(t("ui.failedToLoadTheBonuses"));
    } finally {
      setLoadingBonuses(false);
    }
  };

  const fetchSettings = async (companyIdArg?: string) => {
    try {
      setLoadingSettings(true);
      let cid = companyIdArg || settingsCompanyId;
      if (!cid) {
        const companiesRes = await fetch("/api/companies", { cache: "no-store" });
        if (companiesRes.ok) {
          const list = await companiesRes.json().catch(() => []);
          if (Array.isArray(list)) {
            setSettingsCompanies(list.filter((c) => c && c.id));
            cid = String(list.find((c) => c && c.id)?.id ?? "");
          }
        }
      }
      if (!cid) {
        toastError(t("ui.failedToLoadTheHr"));
        return;
      }
      setSettingsCompanyId(cid);
      const res = await fetch(`/api/hr/settings?companyId=${encodeURIComponent(cid)}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setSettings(data.settings);
        setAccounts(data.accounts || []);
        setMappingValidation(data.mappingValidation);
      }
    } catch {
      toastError(t("ui.failedToLoadTheHr"));
    } finally {
      setLoadingSettings(false);
    }
  };

  // Switching tabs is a user action, so it loads that tab's data directly rather
  // than through an effect that would mirror the click back into state.
  const switchTab = (tab: typeof activeTab) => {
    setActiveTab(tab);
    if (tab === "runs") void reloadRuns();
    if (tab === "loans") void fetchAdvances();
    if (tab === "bonuses") void fetchBonusesAndPenalties();
    if (tab === "settings") void fetchSettings();
  };

  const [companyGaps, setCompanyGaps] = useState<Record<string, { name: string; missing: string[] }>>({});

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
      fetch("/api/hr/departments"),
      // The payroll lock is refused until the payroll accounts are linked, and
      // that refusal is easy to miss as a toast. Load the gap with the runs so
      // the screen says it before anyone presses lock.
      // Naming no company answers 400 COMPANY_REQUIRED on every arrival: it
      // logged an error on a page that then worked. Ask for the company the
      // reader works in; a group-level user's gap is loaded per company below,
      // from the runs themselves.
      user?.companyId
        ? fetch(`/api/hr/settings?companyId=${encodeURIComponent(user.companyId)}`, { cache: "no-store" })
        : Promise.resolve(null),
    ])
      .then(async ([empRes, runRes, trRes, deptRes, settingsRes]) => {
        if (empRes.ok) setEmployees(await empRes.json());
        if (runRes.ok) {
          const loadedRuns = await runRes.json();
          setRuns(loadedRuns);
          const companyIds: string[] = Array.from(
            new Set<string>((Array.isArray(loadedRuns) ? loadedRuns : []).map((run: { companyId?: string }) => String(run.companyId ?? "")).filter(Boolean)),
          );
          const gapEntries = await Promise.all(
            companyIds.map(async (id) => {
              try {
                const res = await fetch(`/api/hr/settings?companyId=${encodeURIComponent(id)}`, { cache: "no-store" });
                if (!res.ok) return null;
                const data = await res.json().catch(() => ({}));
                const validation = data?.mappingValidation;
                if (!validation || validation.isValid) return null;
                const run = (Array.isArray(loadedRuns) ? loadedRuns : []).find((r: { companyId?: string }) => r.companyId === id);
                const name = run?.Company?.nameAr || run?.Company?.name || id;
                return [id, { name, missing: validation.missingAccounts ?? [] }] as const;
              } catch {
                return null;
              }
            }),
          );
          const nextGaps: Record<string, { name: string; missing: string[] }> = {};
          for (const entry of gapEntries) if (entry) nextGaps[entry[0]] = entry[1];
          setCompanyGaps(nextGaps);
        }
        if (trRes.ok) {
          const trData = await trRes.json();
          if (Array.isArray(trData)) setTreasuries(trData);
        }
        if (deptRes.ok) {
          const deptData = await deptRes.json();
          const list = Array.isArray(deptData) ? deptData : deptData?.departments;
          if (Array.isArray(list)) setDepartments(list);
        }
        if (settingsRes?.ok) {
          const settingsData = await settingsRes.json().catch(() => ({}));
          setSettings(settingsData.settings ?? null);
          setAccounts(settingsData.accounts ?? []);
          setMappingValidation(settingsData.mappingValidation ?? null);
        }
      })
      .catch(() => {
        toastError(t("ui.failedToLoadThePayroll_2"));
      })
      .finally(() => {
        setLoadingRuns(false);
      });
  }, [toastError]);

  const refreshActiveHrData = useCallback(async () => {
    if (activeTab === "loans") {
      await fetchAdvances();
    } else if (activeTab === "runs") {
      await fetchRuns(false);
    }
  }, [activeTab, fetchAdvances, fetchRuns]);

  useAutoRefresh(refreshActiveHrData, ["hr", "treasury"]);

  // ─────────────────────────────────────────────
  // RUNS ACTIONS
  // ─────────────────────────────────────────────
  useEffect(() => {
    if ((!showCalcModal && !showOffCycle) || companyOptions.length > 0) return;
    let cancelled = false;
    fetch("/api/companies", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows: Array<{ id: string; name: string; nameAr: string | null }>) => {
        if (!cancelled && Array.isArray(rows)) setCompanyOptions(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [showCalcModal, showOffCycle, companyOptions.length]);

  const runCalculatePayroll = async (e?: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e?.preventDefault();
    // Every reason to stop is a named message, and the list of reasons lives in
    // one tested place instead of inside the click handler: a stop without a
    // message is the same to the reader as a button that does nothing.
    const guardKey = payrollCalcGuardKey({
      companyCount: companyOptions.length,
      companyId: calcCompanyId,
      scopeType: calcScopeType,
      scopeId: calcScopeId,
    });
    if (guardKey) {
      toastError(t(guardKey));
      return;
    }
    const scope = calcScopeType === "MONTHLY" ? undefined : `${calcScopeType}:${calcScopeId}`;
    const unfinished = isPayrollMonthUnfinished(Number(calcMonth), Number(calcYear), {
      month: getEgyptMonth(),
      year: getEgyptYear(),
    });
    const scopeText =
      calcScopeType === "DEPT"
        ? t("ui.forTheEmployeesOfThe")
        : calcScopeType === "EMP"
          ? t("ui.forTheSelectedEmployeeExcluding")
          : t("ui.forAllActiveEmployees");
    // The sentence said "all active employees" even when the dialog was set to
    // one company, so it promised a scope it was not going to run.
    const chosenCompany = companyOptions.find((c) => c.id === calcCompanyId);
    const companyText = chosenCompany
      ? t("ui.inP1", { p1: chosenCompany.nameAr || chosenCompany.name })
      : "";
    const ok = await confirmAction({
      title: unfinished ? t("ui.warningTheMonthIsNot") : t("ui.confirmThePayrollCalculation"),
      message: unfinished
        ? t("ui.monthP1P2IsNot", { p1: calcMonth, p2: calcYear })
        : t("ui.payrollForMonthP1P2", { p1: calcMonth, p2: calcYear, p3: scopeText, p4: companyText }),
      confirmLabel: t("ui.startTheCalculation"),
    });
    if (!ok) {
      // A dismissed confirmation is an answer: say so, so the button never looks
      // dead.
      toastInfo(t("common.cancelledNotice"));
      return;
    }
    setCalculating(true);
    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "calculate",
          month: Number(calcMonth),
          year: Number(calcYear),
          ...(scope ? { scope } : {}),
          ...(calcCompanyId ? { companyId: calcCompanyId } : {}),
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // The server names the reason (a closed month, no employees, missing
        // settings); it is shown as it comes, never swallowed.
        toastError(data.error || t("ui.failedToCalculateThePayroll"));
        return;
      }

      toastSuccess(t("ui.thePayrollRunWasCalculated"));
      setShowCalcModal(false);
      notifyDataChanged(["hr", "treasury"]);
      await fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setCalculating(false);
    }
  };

  /**
   * Anything that throws before the request — a guard, a translation, the
   * confirmation — used to reject this promise, and a rejected click handler is
   * silence: no request, no message, the dialog stays open. The whole body is
   * wrapped so a failure of any kind reaches the screen.
   */
  const handleCalculatePayroll = async (e?: React.FormEvent) => {
    try {
      await runCalculatePayroll(e);
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    }
  };

  const ocPost = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/hr/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t("ui.anUnexpectedErrorOccurred"));
    return data;
  };

  const openOffCycle = async () => {
    setOcPreview(null);
    setOcTargetId("");
    setOcType("EMP");
    setShowOffCycle(true);
    try {
      setOcDepartments(await ocPost({ action: "scope-departments" }));
    } catch {
      setOcDepartments([]);
    }
  };

  /**
   * The company the exceptional run belongs to: the chosen employee's, or the
   * one picked in the dialog. Without it the server falls back to the actor's
   * company, and an employee in another company is simply not found — which is
   * what previewed as "سيتم احتساب (0)" for a real employee with a salary.
   */
  const offCycleCompanyId = (): string | undefined => {
    if (ocCompanyId) return ocCompanyId;
    if (ocType === "EMP") return employees.find((emp) => emp.id === ocTargetId)?.companyId || undefined;
    return undefined;
  };

  const handleOffCyclePreview = async () => {
    if (!ocTargetId) {
      toastError(ocType === "EMP" ? t("ui.chooseTheEmployeeFirst") : t("ui.chooseTheDepartmentFirst"));
      return;
    }
    setOcBusy(true);
    try {
      const companyId = offCycleCompanyId();
      setOcPreview(
        await ocPost({
          action: "preview-off-cycle",
          month: ocMonth,
          year: ocYear,
          scope: { type: ocType, id: ocTargetId },
          ...(companyId ? { companyId } : {}),
        }),
      );
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setOcBusy(false);
    }
  };

  const handleOffCycleConfirm = async () => {
    if (!ocPreview || ocPreview.included.length === 0) return;
    setOcBusy(true);
    try {
      const companyId = offCycleCompanyId();
      await ocPost({
        action: "calculate",
        month: ocMonth,
        year: ocYear,
        scope: { type: ocType, id: ocTargetId },
        ...(companyId ? { companyId } : {}),
      });
      toastSuccess(t("ui.theExceptionalRunWasCalculated"));
      setShowOffCycle(false);
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setOcBusy(false);
    }
  };

  /** Approve a calculated run: the step that makes it lockable. */
  const handleApproveRun = async (runId: string) => {
    const ok = await confirmAction({
      title: t("ui.approveThePayrollRun"),
      message:
        t("ui.theCalculatedRunWillBe"),
      confirmLabel: t("ui.approve"),
    });
    if (!ok) return;
    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", runId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = String(data.error || t("ui.failedToApproveTheRun"));
        // The accounts are the reason more often than not, and the refusal names
        // them: it stays on the page with the way to fix it.
        if (message.includes("حسابات الرواتب") || message.includes("الحسابات")) {
          setAccountsNeeded({ message, companyId: String(data.companyId ?? "") });
        }
        throw new Error(message);
      }
      toastSuccess(t("ui.thePayrollRunWasApproved"));
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    }
  };

  const handleLockRun = async (runId: string) => {
    const ok = await confirmAction({
      title: t("ui.lockThePayrollRun"),
      message:
        t("ui.theRunWillBeLocked"),
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lock", runId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToLockTheRun"));

      setLockBlockedMessage(null);
      toastSuccess(t("ui.thePayrollRunWasLocked"));
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      const message = errorMessage(err, t("ui.anUnexpectedErrorOccurred"));
      setLockBlockedMessage(message);
      toastError(message);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    const run = runs.find((r) => r.id === runId);
    const periodLabel = run?.Period ? t("ui.monthP1P2", { p1: run.Period.month, p2: run.Period.year }) : "";
    const companyLabel = run?.Company?.nameAr || run?.Company?.name || "";
    const countLabel = run ? t("ui.p1Employees", { p1: run.employeeCount ?? run._count?.Items ?? 0 }) : "";
    const header = [
      periodLabel ? `حذف كشف ${periodLabel}` : "حذف كشف الرواتب",
      companyLabel ? `لشركة «${companyLabel}»` : "",
      countLabel ? `(${countLabel})` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const ok = await confirmAction({
      title: "حذف كشف الرواتب",
      message: t("ui.p1TheRunAndAll", { p1: header }),
      confirmLabel: t("ui.delete"),
    });
    if (!ok) return;
    setDeleteBlocked(null);
    try {
      const res = await fetch(`/api/hr/payroll/${runId}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      // A run that already posted its accrual is never erased, it is cancelled
      // with a reason. The refusal used to land as a toast with no way to act
      // on it, because the cancel button only rendered for approved runs — so a
      // draft run could not be removed at all. The refusal now opens the cancel
      // dialog on the run the user was trying to delete.
      if (res.status === 409 && data?.canCancel) {
        // Opening the cancel dialog straight from the confirm that just closed
        // was swallowed, so the refusal showed nothing on screen. The reason
        // stays on the page with a button that opens the dialog when it can.
        setDeleteBlocked({
          runId,
          message: String(data.error || "الكشف ده ليه أثر مالي، فمش بيتمسح — بيتلغى ويرجع مسودة."),
          label: periodLabel || "الكشف",
        });
        toastError(String(data.error || "الكشف ده ليه أثر مالي، فمش بيتمسح — بيتلغى ويرجع مسودة."));
        return;
      }
      if (!res.ok) throw new Error(data.error || "فشل حذف الكشف");
      toastSuccess("تم حذف كشف الرواتب");
      notifyDataChanged(["hr"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    }
  };

  // Printing from the row asks which company first: the same period can hold a
  // run per company, and the row itself only knows its own.
  // A refused lock must stay on the screen. As a toast it vanished with the
  // reason, and the accountant was left believing the month was closed.
  // The pre-check must ask about the same company the lock will ask about. The
  // settings-tab check answers for whichever company that tab is on, which is
  // how a run on a company without accounts used to fail with no warning.
  const [lockBlockedMessage, setLockBlockedMessage] = useState<string | null>(null);
  // A delete refused because the sheet moved money: the reason and the way
  // through stay on the page, not in a toast that disappears.
  const [deleteBlocked, setDeleteBlocked] = useState<{ runId: string; message: string; label: string } | null>(null);
  // A refusal that names the missing payroll accounts, kept on the page with a
  // button that opens the tab where they are linked.
  const [accountsNeeded, setAccountsNeeded] = useState<{ message: string; companyId: string } | null>(null);
  const [printRunTarget, setPrintRunTarget] = useState<PayrollRun | null>(null);
  const [printRunScope, setPrintRunScope] = useState("__current__");
  const [printRunBusy, setPrintRunBusy] = useState(false);

  const handleRowPrintConfirmed = async () => {
    if (!printRunTarget || printRunBusy) return;
    setPrintRunBusy(true);
    try {
      const detail = await fetchRunDetailById(printRunTarget.id);
      if (!detail) {
        toastError(t("ui.couldNotLoadThePayroll"));
        return;
      }
      await handlePrintPayroll(detail, printRunScope);
      setPrintRunTarget(null);
    } finally {
      setPrintRunBusy(false);
    }
  };

  // Cancelling a run reverses everything it posted. The dialog lists what will
  // be undone before anything happens, and the reason is kept with the run.
  const [cancelTarget, setCancelTarget] = useState<{ id: string; label: string } | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  // The refusal has to be readable inside the dialog. It used to go to a toast
  // only, and a toast under the open dialog is a message nobody sees: cancelling
  // a paid sheet looked like a button that does nothing (D53).
  const [cancelError, setCancelError] = useState("");
  const [cancelErrorCode, setCancelErrorCode] = useState("");
  // One payout per click: the request takes a moment, and a second click
  // posted a second payout voucher for the same sheet.
  const disburseSave = useSaveOnce();

  const handleCancelRun = async (reversePayout = false) => {
    if (!cancelTarget) return;
    if (cancelReason.trim().length < 3) {
      toastError(t("ui.enterTheReasonForCancelling"));
      return;
    }
    setCancelBusy(true);
    setCancelError("");
    setCancelErrorCode("");
    try {
      const res = await fetch(`/api/hr/payroll/${cancelTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim(), reversePayout }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = String(data.error || t("ui.failedToCancelTheRun"));
        setCancelError(message);
        setCancelErrorCode(String(data.code || ""));
        toastError(message);
        return;
      }
      toastSuccess(t("ui.theRunWasCancelledAnd"));
      setCancelTarget(null);
      setCancelReason("");
      setCancelError("");
      setCancelErrorCode("");
      await fetchRuns();
      notifyDataChanged(["hr", "treasury"]);
    } catch (err) {
      // A request that never landed used to leave the dialog open with no word
      // at all: the button looked broken (D53).
      const message = errorMessage(err, t("ui.failedToCancelTheRun"));
      setCancelError(message);
      toastError(message);
    } finally {
      setCancelBusy(false);
    }
  };

  const handleDisburseRun = async (runId: string) => {
    if (!disburseSave.begin()) return;
    try {
      const ok = await confirmAction({
        title: t("ui.payTheRunSSalaries"),
        message:
          t("ui.theNetSalariesOfThis"),
      });
      if (!ok) return;

      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disburse", runId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToPayTheSalaries"));

      toastSuccess(t("ui.theRunSSalariesWere"));
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      disburseSave.end();
    }
  };

  const handleViewRunDetails = async (runId: string) => {
    try {
      const res = await fetch(`/api/hr/payroll/${runId}`);
      if (res.ok) {
        const fullRun = await res.json();
        setSelectedRunDetails(fullRun);
        setPrintCompanyId(fullRun?.companyId || "__current__");
      } else {
        toastError(t("ui.couldNotLoadTheRun"));
      }
    } catch {
      toastError(t("ui.anErrorOccurredWhileLoading"));
    }
  };

  const fetchRunDetailById = async (runId: string): Promise<PayrollRunDetail | null> => {
    const res = await fetch(`/api/hr/payroll/${runId}`);
    if (!res.ok) return null;
    return res.json();
  };

  // `scopeOverride` lets the row action print with the company the user picked
  // in its dialog; the details modal keeps using the stored choice.
  const handlePrintPayroll = async (run?: PayrollRunDetail | null, scopeOverride?: string) => {
    const base = run || selectedRunDetails;
    if (!base) return;
    const companyScope = scopeOverride ?? printCompanyId;
    if (printingPayroll) return;
    setPrintingPayroll(true);
    try {
      const samePeriodRuns = runs.filter(
        (r) => r.Period?.month === base.Period?.month && r.Period?.year === base.Period?.year && (r.scopeKey ?? "MONTHLY") === ((base as { scopeKey?: string }).scopeKey ?? "MONTHLY")
      );

      let targetRuns: PayrollRun[] = [];
      if (companyScope === "__all__") {
        targetRuns = samePeriodRuns;
      } else if (companyScope === "__current__" || companyScope === base.companyId) {
        targetRuns = samePeriodRuns.filter((r) => r.companyId === base.companyId);
        if (targetRuns.length === 0) {
          await printHtmlDocument(buildPayrollPrintHtml([base], locale), t("common.print"));
          return;
        }
      } else {
        targetRuns = samePeriodRuns.filter((r) => r.companyId === companyScope);
      }

      if (targetRuns.length === 0) {
        await printHtmlDocument(buildPayrollPrintHtml([base], locale), t("common.print"));
        return;
      }

      const details = await Promise.all(targetRuns.map((r) => fetchRunDetailById(r.id)));
      const okDetails = details.filter((d): d is PayrollRunDetail => Boolean(d && Array.isArray(d.Items)));
      if (okDetails.length !== targetRuns.length) {
        toastError(t("ui.couldNotPrepareThePrint"));
        return;
      }

      // Stable order: company name
      okDetails.sort((a, b) => {
        const an = a.Company?.nameAr || a.Company?.name || "";
        const bn = b.Company?.nameAr || b.Company?.name || "";
        return an.localeCompare(bn, "ar");
      });

      await printHtmlDocument(buildPayrollPrintHtml(okDetails, locale), t("common.print"));
    } catch (err) {
      toastError(errorMessage(err, t("ui.anErrorOccurredWhilePreparing")));
    } finally {
      setPrintingPayroll(false);
    }
  };

  // ADVANCES CRUD ACTIONS
  // ─────────────────────────────────────────────
  const openAddAdvanceModal = () => {
    advRequestIdRef.current = null;
    setEditingAdvanceId(null);
    setAdvEmployeeId("");
    setAdvTreasuryId("");
    setAdvAmount("");
    setAdvMonth(getEgyptMonth());
    setAdvYear(getEgyptYear());
    setAdvRequestDate(formatEgyptDateISO(new Date()));
    setAdvReason("");
    setRuleWarn(null);
    setShowAdvanceModal(true);
  };

  const handleRequestAdvance = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    // A press while another request is in flight used to return with nothing on
    // the screen at all, which reads as a dead button.
    if (ruleBusy) {
      toastInfo(t("ui.saving"));
      return;
    }
    if (!advEmployeeId) {
      toastError(t("ui.pleaseChooseTheEmployeeFirst"));
      return;
    }
    const parsedAmount = parseFloat(advAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toastError(t("ui.pleaseEnterAValidAdvance"));
      return;
    }
    if (!force) {
      const emp = employees.find((e) => e.id === advEmployeeId);
      const empName = emp ? emp.fullNameAr || emp.fullName : "";
      const resolvedTreasuryId = advTreasuryId || pickDefaultTreasuryId(advEmployeeId);
      const resolvedTreasury = treasuries.find((tr) => tr.id === resolvedTreasuryId);
      const treasurySummary = resolvedTreasury
        ? t("ui.p1BalanceP2Egp", { p1: resolvedTreasury.name, p2: formatNumberByLocale(resolvedTreasury.currentBalance, locale) })
        : t("ui.theCompanySDefaultTreasury");
      const ok = await confirmAction({
        title: editingAdvanceId ? t("ui.confirmTheAdvanceEdit") : t("ui.confirmTheAdvancePayment"),
        message: t("ui.p1AmountP2EgpPaid", { p1: empName ? t("ui.employeeP1", { p1: empName }) : "", p2: formatNumberByLocale(parsedAmount, locale), p3: treasurySummary }),
        confirmLabel: editingAdvanceId ? t("ui.confirmTheEdit") : t("ui.confirmThePayment"),
      });
      if (!ok) {
        toastInfo(t("common.cancelledNotice"));
        return;
      }
    }
    if (!editingAdvanceId && !advRequestIdRef.current) {
      advRequestIdRef.current = globalThis.crypto.randomUUID();
    }
    setRuleBusy(true);
    try {
      const isEdit = Boolean(editingAdvanceId);
      const sendAdvance = async (extra: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string } = {}) => {
        const result = await submitAdvanceRequest(fetch as unknown as FetchLike, { ...(
          isEdit
            ? {
                ...(force ? { force: true } : {}),
                id: editingAdvanceId,
                employeeId: advEmployeeId,
                treasuryId: advTreasuryId || undefined,
                amount: parsedAmount,
                deductMonth: Number(advMonth),
                deductYear: Number(advYear),
                requestDate: advRequestDate || undefined,
                reason: advReason,
              }
            : {
                ...(force ? { force: true } : {}),
                employeeId: advEmployeeId,
                treasuryId: advTreasuryId || undefined,
                amount: parsedAmount,
                deductMonth: Number(advMonth),
                deductYear: Number(advYear),
                requestDate: advRequestDate || undefined,
                reason: advReason,
                clientRequestId: advRequestIdRef.current,
              }
        ), ...extra });
        // The result carries the status and the body, so a refusal, a network
        // failure and a success are all answered here instead of throwing past
        // the handler and closing the form with nothing said.
        return {
          ok: result.ok,
          status: result.status,
          json: async (): Promise<Record<string, unknown>> => result.data,
        };
      };
      let res = await sendAdvance();
      let data: Record<string, unknown> = await res.json().catch(() => ({}));
      if (res.status === 409 && isInsufficientFunds(data)) {
        const acceptance = await askOverdraftAcceptance(askReason, data);
        if (!acceptance) {
          toastInfo(t("common.cancelledNotice"));
          return;
        }
        res = await sendAdvance(acceptance);
        data = await res.json().catch(() => ({}));
      }
      if (res.status === 409 && data?.code === "RULE_WARNING") {
        setRuleWarn({
          kind: "advance",
          messages: Array.isArray(data.warnings) && data.warnings.length ? data.warnings : [data.error || "مخالفة لقواعد العمل"],
        });
        return;
      }
      if (!res.ok) {
        throw new Error(String(data.error ?? (isEdit ? t("ui.failedToEditTheAdvance") : t("ui.failedToRecordTheAdvance"))));
      }

      advRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess(isEdit ? t("ui.theAdvanceWasUpdatedAnd") : t("ui.theAdvanceWasRecordedAnd"));
      setShowAdvanceModal(false);
      setEditingAdvanceId(null);
      setAdvEmployeeId("");
      setAdvTreasuryId("");
      setAdvAmount("");
      setAdvReason("");
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setRuleBusy(false);
    }
  };

  const handleEditAdvance = (adv: Advance) => {
    advRequestIdRef.current = null;
    setEditingAdvanceId(adv.id);
    setAdvEmployeeId(adv.employeeId);
    setAdvTreasuryId(adv.treasuryAccountId || pickDefaultTreasuryId(adv.employeeId));
    setAdvAmount(String(adv.amount ?? ""));
    setAdvMonth(Number(adv.deductMonth || getEgyptMonth()));
    setAdvYear(Number(adv.deductYear || getEgyptYear()));
    const rawDate = adv.requestDate || adv.disbursedAt || adv.createdAt;
    setAdvRequestDate(rawDate ? formatEgyptDateISO(new Date(rawDate)) : formatEgyptDateISO(new Date()));
    setAdvReason(adv.reason || "");
    setRuleWarn(null);
    setShowAdvanceModal(true);
  };

  const handleDeleteAdvance = async (adv: Advance) => {
    const empName = adv.Employee?.fullNameAr || adv.Employee?.fullName || t("ui.employee");
    const ok = await confirmAction({
      title: t("ui.deleteTheAdvance"),
      message: adv.disbursedAt
        ? t("ui.areYouSureYouWant", { p1: formatNumberAr(adv.amount), p2: empName })
        : t("ui.areYouSureYouWant_2", { p1: empName }),
      confirmLabel: t("ui.delete"),
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/hr/advances?id=${encodeURIComponent(adv.id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToDeleteTheAdvance"));
      toastSuccess(t("ui.theAdvanceWasDeletedAnd"));
      if (selectedAdvanceDetails?.id === adv.id) setSelectedAdvanceDetails(null);
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anErrorOccurredWhileDeleting")));
    }
  };

  const handleAdvanceAction = async (id: string, action: "disburse" | "cancel" | "repay") => {
    const actionLabel =
      action === "disburse"
        ? t("ui.activateAndPay")
        : action === "cancel"
          ? t("ui.cancelAndReverse")
          : t("ui.directCashRepayment");
    const ok = await confirmAction({
      title: t("ui.p1TheAdvance", { p1: actionLabel }),
      message:
        action === "repay"
          ? t("ui.areYouSureYouWant_3")
          : action === "cancel"
            ? t("ui.areYouSureYouWant_4")
            : t("ui.areYouSureYouWant_5", { p1: actionLabel }),
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/advances", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToP1TheAdvance", { p1: actionLabel }));

      toastSuccess(t("ui.theAdvanceWasP1Successfully", { p1: actionLabel }));
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    }
  };

  const handleRepayAdvance = async (adv: Advance) => {
    const empName = adv.Employee?.fullNameAr || adv.Employee?.fullName || t("ui.employee");
    const ok = await confirmAction({
      title: t("ui.recordADirectCashRepayment"),
      message: t("ui.areYouSureYouWant_6", { p1: formatNumberAr(adv.amount), p2: empName, p3: adv.deductMonth, p4: adv.deductYear }),
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/advances", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: adv.id, action: "repay" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToRecordTheAdvance_2"));

      toastSuccess(t("ui.theAdvanceRepaymentP1Egp", { p1: formatNumberAr(adv.amount) }));
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anErrorOccurredWhileRepaying")));
    }
  };

  // ─────────────────────────────────────────────
  // BONUSES & PENALTIES ACTIONS
  // ─────────────────────────────────────────────
  const handleCreateBonus = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (ruleBusy) return;
    if (!bonusEmployeeId) {
      toastError(t("ui.pleaseChooseTheEmployeeFirst"));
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
      if (!res.ok) throw new Error(data.error || t("ui.failedToRecordTheBonus"));

      bonusRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess(t("ui.theBonusWasRecordedAnd"));
      setShowBonusModal(false);
      setBonusTitle("");
      setBonusAmount("");
      setBonusPercentage("");
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setRuleBusy(false);
    }
  };

  const handleBonusAction = async (id: string, action: "cancel") => {
    const ok = await confirmAction({
      title: t("ui.cancelTheBonus"),
      message: t("ui.areYouSureYouWant_7"),
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/bonuses", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToCancelTheBonus"));

      toastSuccess(t("ui.theBonusWasCancelled"));
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    }
  };

  const handleCreatePenalty = async (e?: React.FormEvent, force = false) => {
    e?.preventDefault();
    if (ruleBusy) return;
    if (!penaltyEmployeeId) {
      toastError(t("ui.pleaseChooseTheEmployeeFirst"));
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
      if (!res.ok) throw new Error(data.error || t("ui.failedToRecordThePenalty"));

      penaltyRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess(t("ui.thePenaltyWasRecordedAnd"));
      setShowPenaltyModal(false);
      setPenaltyTitle("");
      setPenaltyAmount("");
      setPenaltyReason("");
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setRuleBusy(false);
    }
  };

  const handlePenaltyAction = async (id: string, action: "cancel") => {
    const ok = await confirmAction({
      title: t("ui.cancelThePenalty"),
      message: t("ui.areYouSureYouWant_8"),
    });
    if (!ok) return;

    try {
      const res = await fetch("/api/hr/penalties", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t("ui.failedToCancelThePenalty"));

      toastSuccess(t("ui.thePenaltyWasCancelled"));
      fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    }
  };

  // A bonus or a penalty that never reached a payroll run can be removed for
  // real; one that is already inside a run is refused by the API. The reason is
  // required and kept in the approval log either way.
  const [rowDelete, setRowDelete] = useState<{ kind: "bonus" | "penalty"; id: string; label: string } | null>(null);
  const [rowDeleteReason, setRowDeleteReason] = useState("");
  const [rowDeleteBusy, setRowDeleteBusy] = useState(false);

  const handleRowDelete = async (reason?: string) => {
    if (!rowDelete) return;
    const trimmedReason = (reason ?? rowDeleteReason).trim();
    if (trimmedReason.length < 3) {
      toastError(t("ui.enterTheDeletionReasonFirst"));
      return;
    }
    setRowDeleteBusy(true);
    try {
      const path = rowDelete.kind === "bonus" ? "/api/hr/bonuses" : "/api/hr/penalties";
      const res = await fetch(`${path}?id=${encodeURIComponent(rowDelete.id)}&reason=${encodeURIComponent(trimmedReason)}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(data.error || t("ui.failedToDelete"));
        return;
      }
      toastSuccess(rowDelete.kind === "bonus" ? t("ui.theBonusWasDeletedPermanently") : t("ui.thePenaltyWasDeletedPermanently"));
      setRowDelete(null);
      setRowDeleteReason("");
      await fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setRowDeleteBusy(false);
    }
  };

  // ─────────────────────────────────────────────
  // SETTINGS & ACCOUNTS SAVE
  // ─────────────────────────────────────────────
  const handleSaveSettings = async (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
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
      if (!res.ok) throw new Error(data.error || t("ui.failedToSaveTheSettings"));

      toastSuccess(t("ui.theHrPoliciesSettingsAnd"));
      fetchSettings();
    } catch (err) {
      toastError(errorMessage(err, t("ui.anUnexpectedErrorOccurred")));
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div dir={dir} className="space-y-6">
      {/* Top Header */}
      <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border p-6 shadow-sm ${SECTION_THEME.payroll.border} ${SECTION_THEME.payroll.surface}`}>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <SectionIcon section="payroll" />
            {t("ui.payrollAdvancesAndBonuses")}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {t("ui.aCompleteFinanceFlowFor")}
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
            {t("ui.payrollRuns")}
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
            {t("ui.advances")}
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
            {t("ui.bonusesAndPenalties")}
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
            {t("ui.hrPoliciesAndAccounts")}
          </button>
        </div>
      </div>

      {/* ───────────────────────────────────────────── */}
      {/* TAB 1: PAYROLL RUNS                           */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "runs" && (
        <div className="space-y-6">
          {/* On a phone the three actions used to share one row with the heading:
              "كشف استثنائي" was clipped off the edge and "احتساب كشف جديد" was
              squeezed into three lines. The heading now keeps its own line and
              each action takes the full width below it. */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
              <Calculator size={20} className="shrink-0 text-blue-600" />
              {t("ui.runsAndMonthlyPayrollSheets")}
            </h2>
            <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:items-center">
              <RefreshButton onRefresh={fetchRuns} refreshing={loadingRuns} className="w-full justify-center sm:w-auto" />
              {/* The runs list is a table of money like every other list, and it
                  was the one with no way out to Excel: a sheet could only be
                  printed or opened run by run. */}
              <ExportButton
                filename={`payroll-runs-${new Date().toISOString().slice(0, 10)}`}
                disabled={runs.length === 0}
                getExport={() => ({
                  headers: [
                    t("ui.monthPeriod"),
                    t("ui.company"),
                    t("ui.employees"),
                    t("ui.totalWages"),
                    t("ui.totalDeductions"),
                    t("ui.netForEmployees"),
                    t("ui.status"),
                  ],
                  columnTypes: [undefined, undefined, "number", "number", "number", "number", undefined],
                  rows: runs.map((r) => [
                    t("ui.monthP1P2_2", { p1: r.Period?.month, p2: r.Period?.year }),
                    treasuryOwnerNames.get(r.companyId) ?? "",
                    String(r.employeeCount ?? 0),
                    String(r.totalGross ?? 0),
                    String(r.totalDeductions ?? 0),
                    String(r.totalNet ?? 0),
                    payrollStatusLabel(t, effectivePayrollStatus(r)),
                  ]),
                })}
              />
              <button
                onClick={() => setShowCalcModal(true)}
                className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 sm:w-auto"
              >
                <Calculator size={18} className="shrink-0" />
                {t("ui.calculateANewRun")}
              </button>
              <button
                onClick={openOffCycle}
                className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-blue-200 bg-white px-4 py-2.5 text-sm font-medium text-blue-700 shadow-sm transition-colors hover:bg-gray-50 sm:w-auto"
              >
                <Calculator size={18} className="shrink-0" />
                {t("ui.exceptionalRun")}
              </button>
            </div>
          </div>

          {Object.values(companyGaps).length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <AlertOctagon className="mt-0.5 shrink-0 text-amber-600" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-amber-900">
                    {t("ui.theseRunsWillNotLock")}
                  </p>
                  {Object.entries(companyGaps).map(([id, gap]) => (
                    <div key={id} className="mt-1 text-xs text-amber-800">
                      <span className="font-semibold">{gap.name}</span>
                      {gap.missing.length > 0 && <span> {t("ui.missingP1", { p1: gap.missing.join("، ") })}</span>}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => switchTab("settings")}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                  >
                    {t("ui.chooseTheAccountsFromThe")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {deleteBlocked && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">مش هينفع يتمسح — الكشف ليه أثر مالي</p>
              <p className="mt-1 whitespace-pre-line">{deleteBlocked.message}</p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCancelTarget({ id: deleteBlocked.runId, label: deleteBlocked.label });
                    setCancelReason("");
                    setCancelError("");
                    setCancelErrorCode("");
                    setDeleteBlocked(null);
                  }}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                >
                  إلغاء الكشف بسبب
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteBlocked(null)}
                  className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                >
                  {t("ui.close")}
                </button>
              </div>
            </div>
          )}

          {accountsNeeded && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
              <p className="font-semibold">حسابات الرواتب مش مكتملة</p>
              <p className="mt-1 whitespace-pre-line">{accountsNeeded.message}</p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    // Straight to the tab that fixes it, on the same company the
                    // refusal named: a toast alone leaves an accountant hunting
                    // for the screen.
                    if (accountsNeeded.companyId) setSettingsCompanyId(accountsNeeded.companyId);
                    switchTab("settings");
                    setAccountsNeeded(null);
                  }}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  اختار الحسابات
                </button>
                <button
                  type="button"
                  onClick={() => setAccountsNeeded(null)}
                  className="rounded-lg border border-rose-300 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                >
                  {t("ui.close")}
                </button>
              </div>
            </div>
          )}

          {lockBlockedMessage && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
              <div className="flex items-start gap-3">
                <AlertOctagon className="mt-0.5 shrink-0 text-rose-600" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-rose-900">{t("ui.theRunIsNotLocked")}</p>
                  <p className="mt-1 whitespace-pre-line text-xs text-rose-800">{lockBlockedMessage}</p>
                  <button
                    type="button"
                    onClick={() => switchTab("settings")}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700"
                  >
                    {t("ui.chooseTheAccountsFromThe")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* The lock refusal was only a toast, so the accounts were invisible
              until someone pressed lock and read a message. The gap is shown on
              the screen that needs it, with the way to close it. */}
          {mappingValidation && !mappingValidation.isValid && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <AlertOctagon className="mt-0.5 shrink-0 text-amber-600" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-amber-900">
                    {t("ui.thePayrollRunWillNot", { p1: mappingValidation.missingAccounts.length })}
                  </p>
                  <ul className="mt-1 list-inside list-disc space-y-0.5 text-xs text-amber-800">
                    {mappingValidation.missingAccounts.map((account: string, index: number) => (
                      <li key={`${account}-${index}`}>{account}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => switchTab("settings")}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                  >
                    {t("ui.chooseTheAccountsFromThe")}
                  </button>
                </div>
              </div>
            </div>
          )}

          <StatsCards
        section="payroll"
            columns={5}
            stats={[
              { label: t("ui.totalRuns"), value: formatNumberByLocale(runs.length, locale), icon: <Banknote size={18} />, tone: "sky" },
              { label: t("ui.includedInTheLastMonth"), value: formatNumberByLocale(latestPeriodEmployeeCount(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY")), locale), icon: <Users size={18} />, tone: "green" },
              { label: t("ui.activeEmployees"), value: formatNumberByLocale(employees.filter((employee) => employee.status === "ACTIVE").length, locale), icon: <Users size={18} />, tone: "green" },
              { label: t("ui.totalWagesCalculatedMonthlyRuns"), value: t("ui.p1Egp", { p1: formatNumberByLocale(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY").reduce((sum, r) => sum + (r.totalGross || 0), 0), locale) }), icon: <TrendingUp size={18} />, tone: "amber" },
              { label: t("ui.netCalculatedForTheMonthly") + formatNumberByLocale(sumDisbursedPayrollNet(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY")), locale) + ")", value: t("ui.p1Egp", { p1: formatNumberByLocale(sumCalculatedPayrollNet(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY")), locale) }), icon: <Wallet size={18} />, tone: "emerald" },
            ]}
          />

          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 font-semibold text-start">{t("ui.monthPeriod")}</th>
                    <th className="p-3 font-semibold text-start">{t("ui.employees")}</th>
                    <th className="p-3 font-semibold text-start">{t("ui.totalWages")}</th>
                    <th className="p-3 font-semibold text-start">{t("ui.totalDeductions")}</th>
                    <th className="p-3 font-semibold text-start">{t("ui.netForEmployees")}</th>
                    <th className="p-3 font-semibold text-start">{t("ui.status")}</th>
                    <th className="p-3 font-semibold text-center">{t("ui.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {runs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        {t("ui.noPayrollRunsHaveBeen")}
                      </td>
                    </tr>
                  ) : (
                    runs.slice((runsPage - 1) * PAGE_SIZE, runsPage * PAGE_SIZE).map((r) => (
                      <tr key={r.id} className="hover:bg-gray-50 transition-colors">
                        <td className="p-3 font-bold text-gray-900">
                          {t("ui.monthP1P2_2", { p1: r.Period?.month, p2: r.Period?.year })}
                          {r.scopeKey && r.scopeKey !== "MONTHLY" && (
                            <span className="ms-2 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              {r.scopeKey.startsWith("EMP:") ? t("ui.exceptionalEmployee") : t("ui.exceptionalDepartment")}
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-medium text-gray-700">{t("ui.p1Employees_2", { p1: r.employeeCount })}</td>
                        <td className="p-3 font-semibold text-emerald-600">{t("ui.p1Egp_2", { p1: formatNumberByLocale(r.totalGross, locale) })}</td>
                        <td className="p-3 font-semibold text-rose-600">{t("ui.p1Egp_2", { p1: formatNumberByLocale(r.totalDeductions, locale) })}</td>
                        <td className="p-3 font-extrabold text-blue-700">{t("ui.p1Egp_2", { p1: formatNumberByLocale(r.totalNet, locale) })}</td>
                        <td className="p-3">
                          {/* Every run states its status. The cell used to be
                              blank for anything that was not lockable, next to a
                              "غير مؤهل للقفل" note, so the user could not tell
                              what the run actually was. */}
                          {/* The state shown is the one the sheet is really in: a
                              run whose accrual is in the journal is posted, even
                              when its status column still says APPROVED. */}
                          {/* One badge, not two: a locked run drew the status badge
                              and then an identical «مقفل» badge under it, so the
                              column read as two states. A posted run says both
                              things in one place. */}
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-bold border inline-flex items-center gap-1 w-fit ${
                              effectivePayrollStatus(r) === "LOCKED"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : "bg-blue-50 text-blue-700 border-blue-200"
                            }`}
                          >
                            {effectivePayrollStatus(r) === "LOCKED" && <Lock size={12} />}
                            {payrollStatusLabel(t, effectivePayrollStatus(r))}
                            {effectivePayrollStatus(r) === "LOCKED" && (
                              <span className="font-normal">· مرحّل</span>
                            )}
                          </span>
                          {(r.disbursedAt || (r.paidFromTreasury ?? 0) > 0) && (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-sky-50 text-sky-700 border border-sky-200 mt-1 block w-fit">
                              {t("ui.paid")}
                              {r.payoutVouchers && r.payoutVouchers.length > 0
                                ? ` · ${r.payoutVouchers[0].voucherNumber ?? ""} · ${money(r.payoutVouchers[0].amount)} · ${new Date(r.payoutVouchers[0].date).toLocaleDateString("ar-EG-u-nu-latn")}`
                                : ""}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <RowAction label={t("ui.viewTheLines")} icon={<Eye size={18} />} onClick={() => handleViewRunDetails(r.id)} tone="primary" />
                            <RowAction label={t("ui.printThePayrollRun")} icon={<Printer size={18} />} onClick={() => { setPrintRunTarget(r); setPrintRunScope("__current__"); }} disabled={printingPayroll} />

                            {canApprovePayrollRun(effectivePayrollStatus(r)) && (
                              <button
                                onClick={() => handleApproveRun(r.id)}
                                className="px-3 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                                title={t("ui.theStepThatAllowsThe")}
                              >
                                <CheckCircle2 size={13} />
                                {t("ui.approve")}
                              </button>
                            )}

                            {canLockPayrollRun(effectivePayrollStatus(r)) && (
                              <button
                                onClick={() => handleLockRun(r.id)}
                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                              >
                                <Lock size={13} />
                                {t("ui.lockAndPost")}
                              </button>
                            )}

                            {r.status !== "LOCKED" && !canLockPayrollRun(effectivePayrollStatus(r)) && !canApprovePayrollRun(effectivePayrollStatus(r)) && (
                              <span className="text-xs text-gray-400" title={t("ui.theRunMustBeCalculated")}>
                                {t("ui.notEligibleForLocking")}
                              </span>
                            )}

                            {canDeleteRun && (effectivePayrollStatus(r) === "LOCKED" || r.status === "APPROVED" || Boolean(r.disbursedAt)) && (
                              <button
                                onClick={() => {
                                  const period = r.Period ? t("ui.monthP1P2", { p1: r.Period.month, p2: r.Period.year }) : "";
                                  setCancelTarget({ id: r.id, label: t("ui.runP1", { p1: period }).trim() });
                                  setCancelReason("");
                                  setCancelError("");
                                  setCancelErrorCode("");
                                }}
                                className="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-medium hover:bg-amber-100"
                                title={t("ui.returnsTheRunToDraft")}
                              >
                                {t("ui.cancelTheRun")}
                              </button>
                            )}

                            {effectivePayrollStatus(r) !== "LOCKED" && canDeleteRun && (
                              <RowAction label={t("ui.deleteTheRun")} icon={<Trash2 size={16} />} onClick={() => handleDeleteRun(r.id)} tone="danger" />
                            )}

                            {/* The payout is read from the voucher, not from a
                                flag: a sheet that was paid can never show the
                                pay button again, and the voucher is one click
                                away instead. */}
                            {effectivePayrollStatus(r) === "LOCKED" && !r.disbursedAt && (r.paidFromTreasury ?? 0) <= 0 && (
                              <button
                                onClick={() => handleDisburseRun(r.id)}
                                className="px-3 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                              >
                                <Wallet size={13} />
                                {t("ui.payTheSalaries")}
                              </button>
                            )}
                            {((r.paidFromTreasury ?? 0) > 0 || r.disbursedAt) && (
                              <Link
                                href="/treasury"
                                className="px-3 py-1 rounded-lg border border-sky-300 bg-sky-50 text-sky-800 text-xs font-semibold hover:bg-sky-100"
                              >
                                {t("ui.viewThePayoutVoucher")}
                              </Link>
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
                  totalItems={runs.length}
                  pageSize={PAGE_SIZE}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───────────────────────────────────────────── */}
      {/* TAB 2: ADVANCES (السلف)                       */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "loans" && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <Coins size={20} className="text-blue-600" />
                {t("ui.advances")}
              </h2>
              <p className="text-xs text-gray-500 mt-1">{t("ui.recordAndFollowUpEmployee")}</p>
            </div>
            <div className="flex items-center gap-2">
              <RefreshButton onRefresh={fetchAdvances} refreshing={loadingAdvances} />
              <button
                onClick={openAddAdvanceModal}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
              >
                <Plus size={16} />
                {t("ui.recordANewAdvance")}
              </button>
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
                          <span>{t("ui.howAdvancesWorkWithThe")}</span>
                          <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded-full text-[11px] font-semibold">{t("ui.immediateExecutionWithoutApprovals")}</span>
                        </h4>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        <div className="bg-white/85 p-3 rounded-lg border border-blue-100 shadow-2xs">
                          <p className="font-bold text-blue-900 flex items-center gap-1.5 mb-1 text-xs">
                            <Calendar size={14} className="text-blue-600" />
                            {t("ui.1RecordAndPayAt")}
                          </p>
                          <p className="text-gray-600 text-[11px] leading-relaxed">
                            {t("ui.anyAdvanceRecordedHere")} <b>{t("ui.treasury")}</b> {t("ui.isPaidAndRecordedAt")} <b>{t("ui.settledByPayroll")}</b>.
                          </p>
                        </div>
                        <div className="bg-white/85 p-3 rounded-lg border border-emerald-100 shadow-2xs">
                          <p className="font-bold text-emerald-900 flex items-center gap-1.5 mb-1 text-xs">
                            <Wallet size={14} className="text-emerald-600" />
                            {t("ui.2DirectCashRepaymentEditing")}
                          </p>
                          <p className="text-gray-600 text-[11px] leading-relaxed">
                            {t("ui.youCanViewEditOr")} <b>{t("ui.directCashRepayment_2")}</b> {t("ui.toDepositItInThe")}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* KPI CARDS */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">{t("ui.totalActiveAndSettledAdvances")}</span>
                      <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><Coins size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-gray-900 mt-2">{t("ui.p1Egp_2", { p1: formatNumberAr(totalAdvancesSum) })}</p>
                    <span className="text-[11px] text-gray-500">{t("ui.p1ActiveAdvances", { p1: nonRejectedAdvances.length })}</span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">{t("ui.advancesScheduledForDeduction")}</span>
                      <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg"><Calendar size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-indigo-700 mt-2">{t("ui.p1Egp_2", { p1: formatNumberAr(activeAdvancesSum) })}</p>
                    <span className="text-[11px] text-indigo-600 font-medium">{t("ui.p1ActiveAndToBe", { p1: activeAdvancesCount })}</span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">{t("ui.settledAndClosedAdvances")}</span>
                      <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg"><CheckCircle2 size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-emerald-700 mt-2">{t("ui.p1Egp_2", { p1: formatNumberAr(completedAdvancesSum) })}</p>
                    <span className="text-[11px] text-emerald-600 font-medium">{t("ui.p1SettledByPayrollOr", { p1: completedAdvancesCount })}</span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">{t("ui.cancelledReversedAdvances")}</span>
                      <div className="p-2 bg-rose-50 text-rose-600 rounded-lg"><Clock size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-rose-700 mt-2">{t("ui.p1Egp_2", { p1: formatNumberAr(cancelledAdvancesSum) })}</p>
                    <span className="text-[11px] text-rose-600 font-medium">{t("ui.notDeductedFromTheSalary")}</span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* FILTERS BAR */}
          <div className="bg-white rounded-xl p-3 border border-gray-100 shadow-xs flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={advSearch}
                onChange={(e) => {
                  setAdvSearch(e.target.value);
                  setAdvPage(1);
                }}
                placeholder={t("ui.searchByEmployeeNameCode")}
                className="w-full ps-9 pe-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { key: "ALL", label: t("ui.all") },
                { key: "APPROVED", label: t("ui.activeForDeduction") },
                { key: "COMPLETED", label: t("ui.settled") },
                { key: "REJECTED", label: t("ui.cancelled") },
              ].map((st) => (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => {
                    setAdvStatusFilter(st.key);
                    setAdvPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    advStatusFilter === st.key
                      ? "bg-blue-600 text-white shadow-xs"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          {/* ADVANCES TABLE */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 text-start">{t("ui.employee")}</th>
                    <th className="p-3 text-start">{t("ui.advanceAmount")}</th>
                    <th className="p-3 text-start">{t("ui.deductionMonthAndAdvanceDate")}</th>
                    <th className="p-3 text-start">{t("ui.reasonAndNotes")}</th>
                    <th className="p-3 text-start">{t("ui.advanceStatusAndScheduling")}</th>
                    <th className="p-3 text-start">{t("ui.paymentAndTreasuryStatus")}</th>
                    <th className="p-3 text-center">{t("ui.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredAdvances.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        {advances.length === 0
                          ? t("ui.noAdvancesRecordedYet")
                          : t("ui.noAdvancesMatchTheSearch")}
                      </td>
                    </tr>
                  ) : (
                    filteredAdvances
                      .slice((advPage - 1) * PAGE_SIZE, advPage * PAGE_SIZE)
                      .map((adv) => {
                        const activePayoutTx = adv.treasuryTransactions?.find(
                          (tx) => tx.voucherType === "PAYMENT" && tx.status === "POSTED",
                        );
                        const canEditAdv =
                          adv.status !== "COMPLETED" &&
                          adv.status !== "REJECTED" &&
                          !adv.payrollItemId;
                        const canDeleteAdv =
                          adv.status !== "COMPLETED" && !adv.payrollItemId;

                        return (
                          <tr key={adv.id} className="hover:bg-gray-50 transition-colors">
                            <td className="p-3 font-bold text-gray-900">
                              <div>
                                <span>{adv.Employee?.fullNameAr || adv.Employee?.fullName}</span>
                                <span className="text-xs text-gray-500 block font-normal">
                                  {t("ui.codeP1P2", { p1: adv.Employee?.code, p2: adv.Employee?.Department
                                    ? `• ${adv.Employee.Department.nameAr || adv.Employee.Department.name}`
                                    : "" })}
                                </span>
                              </div>
                            </td>
                            <td className="p-3 font-extrabold text-blue-700">{t("ui.p1Egp_2", { p1: formatNumberAr(adv.amount) })}</td>
                            <td className="p-3 font-semibold text-gray-800">
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar size={13} className="text-gray-500" />
                                  {t("ui.deductedInP1P2", { p1: adv.deductMonth, p2: adv.deductYear })}
                                </span>
                                {Array.isArray((adv as unknown as { Schedules?: Array<{ month: number; year: number; amount: number }> }).Schedules) &&
                                  ((adv as unknown as { Schedules?: Array<{ month: number; year: number; amount: number }> }).Schedules?.length ?? 0) > 1 && (
                                  <span className="block text-[11px] font-medium text-indigo-700">
                                    {t("ui.deductionSchedule")}
                                    {(adv as unknown as { Schedules: Array<{ month: number; year: number; amount: number }> }).Schedules
                                      .map((s) => t("ui.p1P2P3Egp", { p1: s.month, p2: s.year, p3: formatNumberByLocale(Number(s.amount), locale) }))
                                      .join(" | ")}
                                  </span>
                                )}
                                <span className="block text-[11px] font-normal text-gray-500">
                                  {t("ui.dateP1", { p1: new Date(adv.requestDate || adv.createdAt).toLocaleDateString("ar-EG-u-nu-latn") })}
                                </span>
                              </div>
                            </td>
                            <td className="p-3 text-gray-600 max-w-xs truncate" title={adv.reason}>
                              {adv.reason}
                            </td>
                            <td className="p-3">
                              {adv.status === "PENDING" && (
                                <span className="px-2.5 py-1 rounded-md text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200 inline-flex items-center gap-1">
                                  <Clock size={12} />
                                  {t("ui.notPaid")}
                                </span>
                              )}
                              {(adv.status === "APPROVED" || adv.status === "DEDUCTING") && (
                                <span className="px-2.5 py-1 rounded-md text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200 inline-flex items-center gap-1">
                                  <Clock size={12} />
                                  {t("ui.activeScheduledForDeductionFrom")}
                                </span>
                              )}
                              {adv.status === "REJECTED" && (
                                <span className="px-2.5 py-1 rounded-md text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">
                                  {t("ui.cancelled_2")}
                                </span>
                              )}
                              {adv.status === "COMPLETED" && (
                                <div className="flex flex-col gap-0.5">
                                  <span className="px-2.5 py-1 rounded-md text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200 inline-flex items-center gap-1 w-fit">
                                    <CheckCircle2 size={12} />
                                    {t("ui.settledAndClosed")}
                                  </span>
                                  <span className="text-[11px] text-gray-500">
                                    {adv.payrollItemId ? t("ui.deductedInThePayrollRun") : t("ui.repaidInCashToThe")}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="p-3">
                              {adv.disbursedAt ? (
                                <div className="space-y-0.5">
                                  <span className="text-xs text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-flex items-center gap-1">
                                    <CheckCircle2 size={11} />
                                    {t("ui.paidP1", { p1: new Date(adv.disbursedAt).toLocaleDateString("ar-EG-u-nu-latn") })}
                                  </span>
                                  {activePayoutTx?.treasury?.name && (
                                    <span className="block text-[11px] text-gray-500">
                                      {activePayoutTx.treasury.name} • {activePayoutTx.voucherNumber}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-gray-400 bg-gray-50 px-2 py-0.5 rounded border border-gray-200">
                                  {t("ui.notPaidYet")}
                                </span>
                              )}
                            </td>
                            <td className="p-3 text-center">
                              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                <RowAction label={t("ui.viewTheAdvanceDetailsAnd")} icon={<Eye size={14} />} onClick={() => setSelectedAdvanceDetails(adv)} />

                                {canEditAdv && (
                                  <button
                                    type="button"
                                    onClick={() => handleEditAdvance(adv)}
                                    className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded text-xs font-semibold inline-flex items-center gap-1"
                                    title={t("ui.editTheAdvance")}
                                  >
                                    <Pencil size={12} />
                                    {t("ui.edit")}
                                  </button>
                                )}

                                {adv.status === "PENDING" && (
                                  <button
                                    type="button"
                                    onClick={() => handleAdvanceAction(adv.id, "disburse")}
                                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-semibold shadow-2xs"
                                  >
                                    {t("ui.activateAndPay")}
                                  </button>
                                )}

                                {(adv.status === "APPROVED" || adv.status === "DEDUCTING") && (
                                  <>
                                    {!adv.disbursedAt && (
                                      <button
                                        type="button"
                                        onClick={() => handleAdvanceAction(adv.id, "disburse")}
                                        className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-semibold shadow-2xs"
                                      >
                                        {t("ui.payFromTheTreasury")}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleRepayAdvance(adv)}
                                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold inline-flex items-center gap-1 shadow-2xs"
                                      title={t("ui.recordACashRepaymentAnd")}
                                    >
                                      <Wallet size={13} />
                                      {t("ui.cashRepayment")}
                                    </button>
                                  </>
                                )}

                                {!adv.payrollItemId &&
                                  (adv.status === "PENDING" ||
                                    adv.status === "APPROVED" ||
                                    adv.status === "DEDUCTING") && (
                                    <button
                                      type="button"
                                      onClick={() => handleAdvanceAction(adv.id, "cancel")}
                                      className="px-2 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded text-xs font-semibold inline-flex items-center gap-1"
                                      title={t("ui.cancelTheAdvanceAndReverse")}
                                    >
                                      <XCircle size={12} />
                                      {t("ui.cancel")}
                                    </button>
                                  )}

                                {canDeleteAdv && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteAdvance(adv)}
                                    className="px-2 py-1 bg-red-100 hover:bg-red-200 text-red-700 rounded text-xs font-semibold inline-flex items-center gap-1"
                                    title={t("ui.deleteTheAdvancePermanently")}
                                  >
                                    <Trash2 size={12} />
                                    {t("ui.delete")}
                                  </button>
                                )}

                                {adv.status === "COMPLETED" && (
                                  <span className="text-xs text-emerald-600 font-bold inline-flex items-center gap-1">
                                    <CheckCircle2 size={14} />
                                    {t("ui.settled")}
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

            {filteredAdvances.length > PAGE_SIZE && (
              <div className="p-3 border-t border-gray-100 flex justify-end">
                <Pagination
                  currentPage={advPage}
                  totalPages={Math.ceil(filteredAdvances.length / PAGE_SIZE)}
                  onPageChange={setAdvPage}
                  totalItems={filteredAdvances.length}
                  pageSize={PAGE_SIZE}
                />
              </div>
            )}
          </div>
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
                {t("ui.bonusesAndIncentives")}
              </button>
              <button
                onClick={() => setBonusesSubTab("penalties")}
                className={`px-4 py-2 rounded-md transition-all ${
                  bonusesSubTab === "penalties" ? "bg-white text-blue-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                {t("ui.deductionsAndAdministrativePenalties")}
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
                  {t("ui.addABonusForAn")}
                </button>
              ) : (
                <button
                  onClick={() => setShowPenaltyModal(true)}
                  className="inline-flex items-center gap-2 bg-rose-600 hover:bg-rose-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
                >
                  <Plus size={16} />
                  {t("ui.recordAnAdministrativePenalty")}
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
                    <th className="p-3 text-start">{t("ui.employee")}</th>
                    <th className="p-3 text-start">{t("ui.bonusTitle")}</th>
                    <th className="p-3 text-start">{t("ui.typeCalculation")}</th>
                    <th className="p-3 text-start">{t("ui.amount")}</th>
                    <th className="p-3 text-start">{t("ui.applicationMonth")}</th>
                    <th className="p-3 text-start">{t("ui.status")}</th>
                    <th className="p-3 text-center">{t("ui.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {bonuses.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        {t("ui.noBonusesRecordedYet")}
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
                          {b.calcType === "PERCENTAGE_OF_BASIC" ? t("ui.p1OfTheBasicSalary", { p1: b.percentage }) : t("ui.fixedAmount")}
                        </td>
                        <td className="p-3 font-bold text-emerald-600">{t("ui.p1Egp_3", { p1: formatNumberAr(b.amount) })}</td>
                        <td className="p-3 font-medium">{t("ui.monthP1P2_2", { p1: b.targetMonth, p2: b.targetYear })}</td>
                        <td className="p-3">
                          {b.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">{t("ui.legacyRecord")}</span>}
                          {b.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">{t("ui.activeAndIncludedInThe")}</span>}
                          {b.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">{t("ui.paidWithThePayroll")}</span>}
                          {b.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">{t("ui.cancelled_2")}</span>}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {(b.status === "PENDING" || b.status === "APPROVED") && (
                              <button
                                onClick={() => handleBonusAction(b.id, "cancel")}
                                className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded text-xs font-semibold"
                              >
                                {t("ui.cancel")}
                              </button>
                            )}
                            {!b.payrollItemId && (
                              <button
                                onClick={() => { setRowDelete({ kind: "bonus", id: b.id, label: b.title }); setRowDeleteReason(""); }}
                                className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 rounded text-xs font-semibold"
                                title={t("ui.deleteTheBonusPermanently")}
                              >
                                {t("ui.delete")}
                              </button>
                            )}
                            {b.payrollItemId && (
                              <span className="text-[11px] text-gray-500">{t("ui.inAPayrollRun")}</span>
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

          {/* PENALTIES TABLE */}
          {bonusesSubTab === "penalties" && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                  <tr>
                    <th className="p-3 text-start">{t("ui.employee")}</th>
                    <th className="p-3 text-start">{t("ui.penaltyTypeReason")}</th>
                    <th className="p-3 text-start">{t("ui.calculation")}</th>
                    <th className="p-3 text-start">{t("ui.deductionAmount")}</th>
                    <th className="p-3 text-start">{t("ui.deductionMonth")}</th>
                    <th className="p-3 text-start">{t("ui.status")}</th>
                    <th className="p-3 text-center">{t("ui.actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {penalties.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        {t("ui.noAdministrativePenaltiesOrDeductions")}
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
                          {p.calcType === "DAILY_RATE" ? t("ui.deductionP1WorkingDays", { p1: p.deductionDays }) : t("ui.directCashAmount")}
                        </td>
                        <td className="p-3 font-bold text-rose-600">{t("ui.p1Egp_4", { p1: formatNumberAr(p.amount) })}</td>
                        <td className="p-3 font-medium">{t("ui.monthP1P2_2", { p1: p.targetMonth, p2: p.targetYear })}</td>
                        <td className="p-3">
                          {p.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">{t("ui.legacyRecord")}</span>}
                          {p.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">{t("ui.activeForDeductionInThe")}</span>}
                          {p.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">{t("ui.deductedFromThePayroll")}</span>}
                          {p.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">{t("ui.cancelled_3")}</span>}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {(p.status === "PENDING" || p.status === "APPROVED") && (
                              <button
                                onClick={() => handlePenaltyAction(p.id, "cancel")}
                                className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded text-xs font-semibold"
                              >
                                {t("ui.cancel")}
                              </button>
                            )}
                            {!p.payrollItemId && (
                              <button
                                onClick={() => { setRowDelete({ kind: "penalty", id: p.id, label: p.title }); setRowDeleteReason(""); }}
                                className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 rounded text-xs font-semibold"
                                title={t("ui.deleteThePenaltyPermanently")}
                              >
                                {t("ui.delete")}
                              </button>
                            )}
                            {p.payrollItemId && (
                              <span className="text-[11px] text-gray-500">{t("ui.inAPayrollRun")}</span>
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
                {t("ui.hrPoliciesAndTheChart")}
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {t("ui.everyRateAndValueIs")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {settingsCompanies.length > 1 && (
                <select
                  className="min-w-48 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  value={settingsCompanyId}
                  onChange={(e) => {
                    setSettingsCompanyId(e.target.value);
                    void fetchSettings(e.target.value);
                  }}
                >
                  {settingsCompanies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nameAr || c.name || c.id}
                    </option>
                  ))}
                </select>
              )}
              <RefreshButton onRefresh={fetchSettings} refreshing={loadingSettings} />
            </div>
          </div>

          {loadingSettings || !settings ? (
            <PrinterLoader label={t("ui.loadingTheCompanySettingsAnd")} />
          ) : (
            <form noValidate onSubmit={handleSaveSettings} className="space-y-6">
              {/* Account Mapping Warning Banner if incomplete */}
              {mappingValidation && !mappingValidation.isValid && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
                  <AlertOctagon className="text-amber-600 shrink-0 mt-0.5" size={20} />
                  <div>
                    <h4 className="font-bold text-amber-900 text-sm">
                      {t("ui.payrollWillNotLockUntil", { p1: mappingValidation.missingAccounts.length })}
                    </h4>
                    <p className="mt-1 text-xs font-medium text-amber-900">
                      {t("ui.chooseEachAccountFromThe")}
                    </p>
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
                  {t("ui.payrollAccountingAccountsChartOf")}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      {t("ui.wagesAndSalariesExpenseAccount")}
                    </label>
                    <select
                      value={settings.payrollExpenseAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, payrollExpenseAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.chooseTheAccountFromThe")}</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      {t("ui.salariesPayableAccountCredit")}
                    </label>
                    <select
                      value={settings.salariesPayableAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, salariesPayableAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.chooseTheAccountFromThe")}</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      {t("ui.mainTreasuryCashAccount")}
                    </label>
                    <select
                      value={settings.treasuryAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, treasuryAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.chooseTheAccountFromThe")}</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      {t("ui.employeeAdvancesClearingAccount")}
                    </label>
                    <select
                      value={settings.advancesAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, advancesAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.chooseTheAccountFromThe")}</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      {t("ui.socialInsuranceAuthorityAccount")}
                    </label>
                    <select
                      value={settings.socialInsuranceAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, socialInsuranceAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.chooseTheAccountFromThe")}</option>
                      {accounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.code} - {acc.name} ({acc.accountType})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      {t("ui.taxAuthorityIncomeTaxAccount")}
                    </label>
                    <select
                      value={settings.taxAuthorityAccountId || ""}
                      onChange={(e) => setSettings({ ...settings, taxAuthorityAccountId: e.target.value || null })}
                      className="w-full border rounded-lg p-2 text-sm focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">{t("ui.chooseTheAccountFromThe")}</option>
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
                  {t("ui.workingHoursAbsenceAndLateness")}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="standardDaysInAMonth" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.standardDaysInAMonth")}</label>
                    <input id="standardDaysInAMonth"
                      type="number"
                      value={settings.standardWorkingDays}
                      onChange={(e) => setSettings({ ...settings, standardWorkingDays: parseInt(e.target.value) || 30 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="workingHoursPerDay" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.workingHoursPerDay")}</label>
                    <input id="workingHoursPerDay"
                      type="number"
                      step="0.5"
                      value={settings.dailyWorkingHours}
                      onChange={(e) => setSettings({ ...settings, dailyWorkingHours: parseFloat(e.target.value) || 8 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="unauthorisedAbsenceDeductionMultiplier" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.unauthorisedAbsenceDeductionMultiplier")}</label>
                    <input id="unauthorisedAbsenceDeductionMultiplier"
                      type="number"
                      step="0.1"
                      value={settings.absenceDeductionMultiplier}
                      onChange={(e) => setSettings({ ...settings, absenceDeductionMultiplier: parseFloat(e.target.value) || 1 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                    <span className="text-[11px] text-gray-400">{t("ui.10OneDayFor")}</span>
                  </div>
                  <div>
                    <label htmlFor="latenessGraceMinutes" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.latenessGraceMinutes")}</label>
                    <input id="latenessGraceMinutes"
                      type="number"
                      value={settings.lateGraceMinutes}
                      onChange={(e) => setSettings({ ...settings, lateGraceMinutes: parseInt(e.target.value) || 0 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="daytimeOvertimeMultiplier" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.daytimeOvertimeMultiplier")}</label>
                    <input id="daytimeOvertimeMultiplier"
                      type="number"
                      step="0.1"
                      value={settings.overtimeWeekdayRate}
                      onChange={(e) => setSettings({ ...settings, overtimeWeekdayRate: parseFloat(e.target.value) || 1.5 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="holidayOvertimeMultiplier" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.holidayOvertimeMultiplier")}</label>
                    <input id="holidayOvertimeMultiplier"
                      type="number"
                      step="0.1"
                      value={settings.overtimeWeekendRate}
                      onChange={(e) => setSettings({ ...settings, overtimeWeekendRate: parseFloat(e.target.value) || 2.0 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Advances Caps */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <Coins className="text-amber-600" size={18} />
                  {t("ui.advanceLimitsAndCaps")}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label htmlFor="maximumAdvanceOfSalary" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.maximumAdvanceOfSalary")}</label>
                    <input id="maximumAdvanceOfSalary"
                      type="number"
                      value={settings.maxAdvancePercentOfSalary}
                      onChange={(e) => setSettings({ ...settings, maxAdvancePercentOfSalary: parseFloat(e.target.value) || 50 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Social Insurance and Income Tax */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <DollarSign className="text-blue-600" size={18} />
                  {t("ui.socialInsuranceAndIncomeTax")}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                  <div>
                    <label htmlFor="employeeSocialInsuranceShare" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.employeeSocialInsuranceShare")}</label>
                    <input id="employeeSocialInsuranceShare"
                      type="number"
                      step="0.05"
                      value={settings.insuranceEmployeeRate}
                      onChange={(e) => setSettings({ ...settings, insuranceEmployeeRate: parseFloat(e.target.value) || 11 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="companySocialInsuranceShare" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.companySocialInsuranceShare")}</label>
                    <input id="companySocialInsuranceShare"
                      type="number"
                      step="0.05"
                      value={settings.insuranceCompanyRate}
                      onChange={(e) => setSettings({ ...settings, insuranceCompanyRate: parseFloat(e.target.value) || 18.75 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="minimumInsurableWage" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.minimumInsurableWage")}</label>
                    <input id="minimumInsurableWage"
                      type="number"
                      value={settings.insuranceMinSalary}
                      onChange={(e) => setSettings({ ...settings, insuranceMinSalary: parseFloat(e.target.value) || 2000 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="maximumInsurableWage" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.maximumInsurableWage")}</label>
                    <input id="maximumInsurableWage"
                      type="number"
                      value={settings.insuranceMaxSalary}
                      onChange={(e) => setSettings({ ...settings, insuranceMaxSalary: parseFloat(e.target.value) || 12600 })}
                      className="w-full border rounded-lg p-2 text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="annualPersonalTaxExemptionEgp" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.annualPersonalTaxExemptionEgp")}</label>
                    <input id="annualPersonalTaxExemptionEgp"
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
                  {savingSettings ? t("ui.saving") : t("ui.saveThePoliciesAndThe")}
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
        title={t("ui.calculateANewMonthlyPayroll")}
      >
        <form noValidate onSubmit={handleCalculatePayroll} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="month" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.month")}</label>
              <select id="month"
                value={calcMonth}
                onChange={(e) => setCalcMonth(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {t("ui.monthP1", { p1: m })}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="year" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.year")}</label>
              <input id="year"
                type="number"
                value={calcYear}
                onChange={(e) => setCalcYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div className="space-y-3">
            {companyOptions.length > 1 && (
              <div>
                <label htmlFor="company_2" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.company_2")}</label>
                <select id="company_2"
                  value={calcCompanyId}
                  onChange={(e) => setCalcCompanyId(e.target.value)}
                  className="w-full border rounded-lg p-2.5 text-sm"
                >
                  <option value="">{t("ui.chooseTheCompany")}</option>
                  {companyOptions.map((c) => (
                    <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="runScope" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.runScope")}</label>
              <select id="runScope"
                value={calcScopeType}
                onChange={(e) => {
                  setCalcScopeType(e.target.value as "MONTHLY" | "DEPT" | "EMP");
                  setCalcScopeId("");
                }}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="MONTHLY">{t("ui.fullMonthAllActiveEmployees")}</option>
                <option value="DEPT">{t("ui.customRunASpecificDepartment")}</option>
                <option value="EMP">{t("ui.customRunASpecificEmployee")}</option>
              </select>
            </div>
            {calcScopeType === "DEPT" && (
              <div>
                <label htmlFor="department" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.department")}</label>
                <select id="department"
                  value={calcScopeId}
                  onChange={(e) => setCalcScopeId(e.target.value)}
                  className="w-full border rounded-lg p-2.5 text-sm"
                >
                  <option value="">{t("ui.chooseTheDepartment_2")}</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.nameAr || d.name}</option>
                  ))}
                </select>
              </div>
            )}
            {calcScopeType === "EMP" && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.employee_2")}</label>
                <SearchableSelect
                  value={calcScopeId}
                  onChange={(value) => {
                    setCalcScopeId(value);
                    const picked = employees.find((emp) => emp.id === value);
                    if (picked?.companyId) setCalcCompanyId(picked.companyId);
                  }}
                  options={employeeSelectOptions}
                  placeholder={t("ui.chooseTheEmployee_2")}
                />
              </div>
            )}
          </div>

          <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg text-xs text-blue-800 space-y-1">
            <p className="font-bold flex items-center gap-1">
              <CheckCircle2 size={14} />
              {t("ui.theSystemWillAutomatically")}
            </p>
            <p>{t("ui.1ReadTheAttendanceAnd")}</p>
            <p>{t("ui.2IncludeTheAdvancesScheduled")}</p>
            <p>{t("ui.3AddTheApprovedBonuses")}</p>
            <p>{t("ui.4CalculateTheSocialInsurance")}</p>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowCalcModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              {t("ui.cancel")}
            </button>
            <button
              // Not type="submit": a capture-phase submit listener elsewhere in
              // the app can preventDefault and stopPropagation before React's
              // onSubmit runs, and then the click reaches nothing at all. The
              // click is wired straight to the handler; Enter still submits the
              // form through onSubmit.
              type="button"
              onClick={() => void handleCalculatePayroll()}
              disabled={calculating}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold shadow-sm disabled:opacity-60"
            >
              {calculating ? t("ui.calculating") : t("ui.startTheCalculation")}
            </button>
          </div>
        </form>
      </FormModal>

      {/* OFF-CYCLE PAYROLL RUN: scope, preview, confirm */}
      <FormModal open={showOffCycle} onClose={() => setShowOffCycle(false)} title={t("ui.exceptionalPayrollRun")}>
        <div className="space-y-4" dir="rtl">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="month-2" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.month")}</label>
              <select id="month-2"
                value={ocMonth}
                onChange={(e) => { setOcMonth(parseInt(e.target.value)); setOcPreview(null); }}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>{t("ui.monthP1", { p1: m })}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="year-2" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.year")}</label>
              <input id="year-2"
                type="number"
                value={ocYear}
                onChange={(e) => { setOcYear(parseInt(e.target.value)); setOcPreview(null); }}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>
          {companyOptions.length > 1 && (
            <div>
              <label htmlFor="company_3" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.company_3")}</label>
              <select id="company_3"
                value={ocCompanyId}
                onChange={(e) => {
                  const companyId = e.target.value;
                  setOcCompanyId(companyId);
                  if (ocType === "EMP" && companyId && !employees.some((emp) => emp.id === ocTargetId && emp.companyId === companyId)) {
                    setOcTargetId("");
                  }
                  setOcPreview(null);
                }}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="">{t("ui.byEmployeeOrDepartment")}</option>
                {companyOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.scope")}</label>
            <div className="flex gap-2">
              {(["EMP", "DEPT"] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => { setOcType(tp); setOcTargetId(""); setOcPreview(null); }}
                  className={`flex-1 px-3 py-2 rounded-lg text-sm font-semibold border ${ocType === tp ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 hover:bg-gray-50"}`}
                >
                  {tp === "EMP" ? t("ui.oneEmployee") : t("ui.department_2")}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">{ocType === "EMP" ? t("ui.employee_2") : t("ui.department")}</label>
            {ocType === "EMP" ? (
              <SearchableSelect
                value={ocTargetId}
                onChange={(v: string) => { setOcTargetId(v); setOcPreview(null); }}
                options={offCycleEmployeeOptions}
                placeholder={t("ui.chooseTheEmployee_3")}
              />
            ) : (
              <SearchableSelect
                value={ocTargetId}
                onChange={(v: string) => { setOcTargetId(v); setOcPreview(null); }}
                options={ocDepartments.map((d) => ({ value: d.id, label: t("ui.p1P2Employees", { p1: d.name, p2: d.employees }) }))}
                placeholder={t("ui.chooseTheDepartment_3")}
              />
            )}
          </div>

          {ocPreview && (
            <div className="space-y-3">
              <div className="p-3 bg-emerald-50 border border-emerald-100 rounded-lg text-xs text-emerald-800">
                <p className="font-bold mb-1">{t("ui.willBeCalculatedP1", { p1: formatNumberAr(ocPreview.included.length) })}</p>
                {ocPreview.included.length === 0 && <p>{t("ui.noEmployeesWillBeCalculated")}</p>}
                {ocPreview.included.map((e) => (
                  <p key={e.id}>{t("ui.p1P2P3Egp_2", { p1: e.code, p2: e.fullNameAr || e.fullName, p3: formatNumberByLocale(e.baseSalary || 0, locale) })}</p>
                ))}
              </div>
              {ocPreview.excluded.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-100 rounded-lg text-xs text-amber-800">
                  <p className="font-bold mb-1">{t("ui.excludedBecauseTheyAreIn", { p1: ocPreview.excluded.length })}</p>
                  {ocPreview.excluded.map((e) => (
                    <p key={e.id}>{"\u2066"}{e.code}{"\u2069"} - {e.fullNameAr || e.fullName}</p>
                  ))}
                </div>
              )}
              <p className="text-xs text-gray-500">{t("ui.calculatingDoesNotLockThe")}</p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowOffCycle(false)} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">
              {t("ui.cancel")}
            </button>
            {!ocPreview ? (
              <button type="button" disabled={ocBusy} onClick={handleOffCyclePreview} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold shadow-sm">
                {ocBusy ? t("ui.loading") : t("ui.preview")}
              </button>
            ) : (
              <button
                type="button"
                disabled={ocBusy || ocPreview.included.length === 0}
                onClick={handleOffCycleConfirm}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-sm font-semibold shadow-sm"
              >
                {ocBusy ? t("ui.calculating") : t("ui.confirmAndCalculate")}
              </button>
            )}
          </div>
        </div>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 2: VIEW PAYROLL RUN DETAILS (PAYSLIPS) */}
      {/* ───────────────────────────────────────────── */}
      {selectedRunDetails && (() => {
        const samePeriodRuns = runs.filter(
          (r) => r.Period?.month === selectedRunDetails.Period?.month && r.Period?.year === selectedRunDetails.Period?.year && (r.scopeKey ?? "MONTHLY") === ((selectedRunDetails as { scopeKey?: string }).scopeKey ?? "MONTHLY")
        );
        const companyOptions = samePeriodRuns.map((r) => ({
          id: r.companyId,
          name: r.Company?.nameAr || r.Company?.name || r.companyId,
        }));
        const uniqueCompanies = companyOptions.filter((c, i, arr) => arr.findIndex((x) => x.id === c.id) === i);
        const companyName = selectedRunDetails.Company?.nameAr || selectedRunDetails.Company?.name || "";
        const fmt = (v: unknown) => formatNumberByLocale(Number(v ?? 0), locale);
        return (
        <FormModal
          open={true}
          onClose={() => setSelectedRunDetails(null)}
          title={t("ui.payrollRunDetailsP1P2", { p1: companyName ? companyName + " - " : "", p2: selectedRunDetails.Period?.month, p3: selectedRunDetails.Period?.year })}
        >
          <div className="space-y-4 max-h-[75vh] overflow-y-auto p-1">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end sm:justify-between bg-white border border-gray-200 rounded-xl p-3">
              <div className="flex-1 min-w-[220px]">
                <label htmlFor="filterByCompanyForPrinting" className="block text-xs font-semibold text-gray-600 mb-1">{t("ui.filterByCompanyForPrinting")}</label>
                <select id="filterByCompanyForPrinting"
                  value={printCompanyId}
                  onChange={(e) => setPrintCompanyId(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  <option value={selectedRunDetails.companyId}>
                    {companyName || t("ui.theCurrentCompany")}
                  </option>
                  {uniqueCompanies.filter((c) => c.id !== selectedRunDetails.companyId).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                  {uniqueCompanies.length > 1 && (
                    <option value="__all__">{t("ui.allCompaniesTogetherASeparate")}</option>
                  )}
                </select>
              </div>
              <TablePrintButton page="hrPayroll" title={"الرواتب"} filename="hr-payroll" getRows={() => {
                  const items = selectedRunDetails.Items || [];
                  const num = (value: number | null | undefined) => Number(value || 0);
                  const nextMonthOf = (item: PayrollItem) =>
                    Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0);
                  const totals = items.reduce(
                    (acc, item) => ({
                      basic: acc.basic + num(item.basicSalary),
                      allowances: acc.allowances + num(item.allowancesAmount),
                      overtime: acc.overtime + num(item.overtimeAmount),
                      bonuses: acc.bonuses + num(item.bonusesAmount),
                      absLate: acc.absLate + num(item.absenceAmount) + num(item.lateAmount),
                      penalties: acc.penalties + num(item.penaltiesAmount),
                      advLoans: acc.advLoans + num(item.advancesAmount) + num(item.loansAmount),
                      nextMonth: acc.nextMonth + nextMonthOf(item),
                      insurance: acc.insurance + num(item.employeeInsuranceAmount),
                      tax: acc.tax + num(item.taxAmount),
                      net: acc.net + num(item.netSalary),
                      remaining: acc.remaining + num(item.remainingAdvanceLoanBalance),
                    }),
                    { basic: 0, allowances: 0, overtime: 0, bonuses: 0, absLate: 0, penalties: 0, advLoans: 0, nextMonth: 0, insurance: 0, tax: 0, net: 0, remaining: 0 }
                  );
                  return {
                    hasTotalsRow: true,
                    headers: [
                      t("hr.payroll.workbook.employee"),
                      t("hr.payroll.workbook.code"),
                      t("hr.payroll.workbook.basic"),
                      t("hr.payroll.workbook.allowances"),
                      t("hr.payroll.workbook.overtime"),
                      t("hr.payroll.workbook.bonuses"),
                      t("hr.payroll.workbook.absenceLate"),
                      t("hr.payroll.workbook.penalties"),
                      t("hr.payroll.workbook.advances"),
                      t("hr.payroll.workbook.scheduledNextMonth"),
                      t("hr.payroll.workbook.insurance"),
                      t("hr.payroll.workbook.tax"),
                      t("hr.payroll.workbook.net"),
                      t("hr.payroll.workbook.remainingAdvances"),
                    ],
                    columnTypes: ["text", "text", "number", "number", "number", "number", "number", "number", "number", "number", "number", "number", "number", "number"],
                    rows: [
                      ...items.map((item) => [
                        item.Employee?.fullNameAr || item.Employee?.fullName || "",
                        item.Employee?.code || "",
                        String(num(item.basicSalary)),
                        String(num(item.allowancesAmount)),
                        String(num(item.overtimeAmount)),
                        String(num(item.bonusesAmount)),
                        String(-(num(item.absenceAmount) + num(item.lateAmount))),
                        String(-num(item.penaltiesAmount)),
                        String(-(num(item.advancesAmount) + num(item.loansAmount))),
                        String(nextMonthOf(item)),
                        String(-num(item.employeeInsuranceAmount)),
                        String(-num(item.taxAmount)),
                        String(num(item.netSalary)),
                        String(num(item.remainingAdvanceLoanBalance)),
                      ]),
                      [
                        `${t("hr.payroll.workbook.total")} (${formatNumberAr(items.length)})`,
                        "",
                        String(totals.basic),
                        String(totals.allowances),
                        String(totals.overtime),
                        String(totals.bonuses),
                        String(-totals.absLate),
                        String(-totals.penalties),
                        String(-totals.advLoans),
                        String(totals.nextMonth),
                        String(-totals.insurance),
                        String(-totals.tax),
                        String(totals.net),
                        String(totals.remaining),
                      ],
                    ],
                  };
                }} />
              <ExportButton
                filename={`payroll-${companyName || "run"}-${selectedRunDetails.Period?.month}-${selectedRunDetails.Period?.year}`}
                disabled={!selectedRunDetails.Items || selectedRunDetails.Items.length === 0}
                getExport={() => {
                  const items = selectedRunDetails.Items || [];
                  const num = (value: number | null | undefined) => Number(value || 0);
                  const nextMonthOf = (item: PayrollItem) =>
                    Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0);
                  const totals = items.reduce(
                    (acc, item) => ({
                      basic: acc.basic + num(item.basicSalary),
                      allowances: acc.allowances + num(item.allowancesAmount),
                      overtime: acc.overtime + num(item.overtimeAmount),
                      bonuses: acc.bonuses + num(item.bonusesAmount),
                      absLate: acc.absLate + num(item.absenceAmount) + num(item.lateAmount),
                      penalties: acc.penalties + num(item.penaltiesAmount),
                      advLoans: acc.advLoans + num(item.advancesAmount) + num(item.loansAmount),
                      nextMonth: acc.nextMonth + nextMonthOf(item),
                      insurance: acc.insurance + num(item.employeeInsuranceAmount),
                      tax: acc.tax + num(item.taxAmount),
                      net: acc.net + num(item.netSalary),
                      remaining: acc.remaining + num(item.remainingAdvanceLoanBalance),
                    }),
                    { basic: 0, allowances: 0, overtime: 0, bonuses: 0, absLate: 0, penalties: 0, advLoans: 0, nextMonth: 0, insurance: 0, tax: 0, net: 0, remaining: 0 }
                  );
                  return {
                    hasTotalsRow: true,
                    headers: [
                      t("hr.payroll.workbook.employee"),
                      t("hr.payroll.workbook.code"),
                      t("hr.payroll.workbook.basic"),
                      t("hr.payroll.workbook.allowances"),
                      t("hr.payroll.workbook.overtime"),
                      t("hr.payroll.workbook.bonuses"),
                      t("hr.payroll.workbook.absenceLate"),
                      t("hr.payroll.workbook.penalties"),
                      t("hr.payroll.workbook.advances"),
                      t("hr.payroll.workbook.scheduledNextMonth"),
                      t("hr.payroll.workbook.insurance"),
                      t("hr.payroll.workbook.tax"),
                      t("hr.payroll.workbook.net"),
                      t("hr.payroll.workbook.remainingAdvances"),
                    ],
                    columnTypes: ["text", "text", "number", "number", "number", "number", "number", "number", "number", "number", "number", "number", "number", "number"],
                    rows: [
                      ...items.map((item) => [
                        item.Employee?.fullNameAr || item.Employee?.fullName || "",
                        item.Employee?.code || "",
                        String(num(item.basicSalary)),
                        String(num(item.allowancesAmount)),
                        String(num(item.overtimeAmount)),
                        String(num(item.bonusesAmount)),
                        String(-(num(item.absenceAmount) + num(item.lateAmount))),
                        String(-num(item.penaltiesAmount)),
                        String(-(num(item.advancesAmount) + num(item.loansAmount))),
                        String(nextMonthOf(item)),
                        String(-num(item.employeeInsuranceAmount)),
                        String(-num(item.taxAmount)),
                        String(num(item.netSalary)),
                        String(num(item.remainingAdvanceLoanBalance)),
                      ]),
                      [
                        `${t("hr.payroll.workbook.total")} (${formatNumberAr(items.length)})`,
                        "",
                        String(totals.basic),
                        String(totals.allowances),
                        String(totals.overtime),
                        String(totals.bonuses),
                        String(-totals.absLate),
                        String(-totals.penalties),
                        String(-totals.advLoans),
                        String(totals.nextMonth),
                        String(-totals.insurance),
                        String(-totals.tax),
                        String(totals.net),
                        String(totals.remaining),
                      ],
                    ],
                  };
                }}
              />
              <button
                type="button"
                onClick={() => handlePrintPayroll(selectedRunDetails)}
                disabled={printingPayroll}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
              >
                <Printer size={16} />
                {printingPayroll ? t("ui.preparingThePrint") : t("ui.printThePayrollRun")}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-gray-50 p-3 rounded-xl border border-gray-200 text-xs">
              <div>
                <span className="text-gray-500">{t("ui.totalWages_2")}</span>
                <p className="font-extrabold text-emerald-600 text-sm">{t("ui.p1Egp_2", { p1: fmt(selectedRunDetails.totalGross) })}</p>
              </div>
              <div>
                <span className="text-gray-500">{t("ui.totalDeductions_2")}</span>
                <p className="font-extrabold text-rose-600 text-sm">{t("ui.p1Egp_2", { p1: fmt(selectedRunDetails.totalDeductions) })}</p>
              </div>
              <div>
                <span className="text-gray-500">{t("ui.totalNet")}</span>
                <p className="font-extrabold text-blue-700 text-sm">{t("ui.p1Egp_2", { p1: fmt(selectedRunDetails.totalNet) })}</p>
              </div>
              <div>
                <span className="text-gray-500">{t("ui.status_2")}</span>
                <p className="font-bold text-gray-800 text-sm">{payrollStatusLabel(t, selectedRunDetails.status)}</p>
              </div>
            </div>

            <div className="border border-gray-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs min-w-[980px]">
                <thead className="bg-gray-100 text-gray-700 border-b">
                  <tr>
                    <th className="p-2 text-start">{t("ui.employee")}</th>
                    <th className="p-2 text-start">{t("ui.net")}</th>
                    <th className="p-2 text-start">{t("ui.basic")}</th>
                    <th className="p-2 text-start">{t("ui.allowances")}</th>
                    <th className="p-2 text-start">{t("ui.overtime")}</th>
                    <th className="p-2 text-start">{t("ui.bonuses")}</th>
                    <th className="p-2 text-start">{t("ui.absenceLateness")}</th>
                    <th className="p-2 text-start">{t("ui.penalties")}</th>
                    <th className="p-2 text-start">{t("ui.advances")}</th>
                    <th className="p-2 text-start">{t("ui.scheduledForNextMonth")}</th>
                    <th className="p-2 text-start">{t("ui.insurance")}</th>
                    <th className="p-2 text-start">{t("ui.tax")}</th>
                    <th className="p-2 text-start">{t("ui.remainingAdvancesAfterThisMonth")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {selectedRunDetails.Items?.map((item) => {
                    const nextMonth = Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0);
                    const remaining = Number(item.remainingAdvanceLoanBalance ?? 0);
                    return (
                    <tr key={item.id} className="hover:bg-gray-50">
                      <td className="p-2 font-bold text-gray-900">
                        {item.Employee?.fullNameAr || item.Employee?.fullName}
                        <span className="block text-[10px] text-gray-400">{item.Employee?.code}</span>
                      </td>
                      <td className="p-2 font-black text-blue-700 text-sm">{t("ui.p1Egp_2", { p1: fmt(item.netSalary) })}</td>
                      <td className="p-2 font-medium">{fmt(item.basicSalary)}</td>
                      <td className="p-2 text-emerald-600">{signPrefixAr(item.allowancesAmount)}{fmt(item.allowancesAmount)}</td>
                      <td className="p-2 text-emerald-600">{signPrefixAr(item.overtimeAmount)}{fmt(item.overtimeAmount)}</td>
                      <td className="p-2 text-emerald-600 font-bold">{signPrefixAr(item.bonusesAmount)}{fmt(item.bonusesAmount)}</td>
                      <td className="p-2 text-rose-600">-{fmt(Number(item.absenceAmount || 0) + Number(item.lateAmount || 0))}</td>
                      <td className="p-2 text-rose-600 font-bold">-{fmt(item.penaltiesAmount)}</td>
                      <td className="p-2 text-rose-600 font-bold">-{fmt(Number(item.advancesAmount || 0) + Number(item.loansAmount || 0))}</td>
                      <td className="p-2 text-indigo-700 font-semibold">{fmt(nextMonth)}</td>
                      <td className="p-2 text-gray-600">-{fmt(item.employeeInsuranceAmount)}</td>
                      <td className="p-2 text-gray-600">-{fmt(item.taxAmount)}</td>
                      <td className="p-2 font-semibold text-amber-700">{t("ui.p1Egp_2", { p1: fmt(remaining) })}</td>
                    </tr>
                    );
                  })}
                </tbody>
                {selectedRunDetails.Items && selectedRunDetails.Items.length > 0 && (() => {
                  const sums = selectedRunDetails.Items.reduce(
                    (acc, item) => ({
                      basic: acc.basic + Number(item.basicSalary || 0),
                      allowances: acc.allowances + Number(item.allowancesAmount || 0),
                      overtime: acc.overtime + Number(item.overtimeAmount || 0),
                      bonuses: acc.bonuses + Number(item.bonusesAmount || 0),
                      absLate: acc.absLate + Number(item.absenceAmount || 0) + Number(item.lateAmount || 0),
                      penalties: acc.penalties + Number(item.penaltiesAmount || 0),
                      advLoans: acc.advLoans + Number(item.advancesAmount || 0) + Number(item.loansAmount || 0),
                      nextMonth: acc.nextMonth + Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0),
                      insurance: acc.insurance + Number(item.employeeInsuranceAmount || 0),
                      tax: acc.tax + Number(item.taxAmount || 0),
                      net: acc.net + Number(item.netSalary || 0),
                      remaining: acc.remaining + Number(item.remainingAdvanceLoanBalance ?? 0),
                    }),
                    { basic: 0, allowances: 0, overtime: 0, bonuses: 0, absLate: 0, penalties: 0, advLoans: 0, nextMonth: 0, insurance: 0, tax: 0, net: 0, remaining: 0 }
                  );
                  return (
                    <tfoot className="bg-gray-100 border-t-2 border-gray-300 font-bold text-gray-800">
                      <tr>
                        <td className="p-2">{t("ui.totalP1", { p1: formatNumberAr(selectedRunDetails.Items.length) })}</td>
                        <td className="p-2 text-blue-800">{t("ui.p1Egp_2", { p1: fmt(sums.net) })}</td>
                        <td className="p-2">{fmt(sums.basic)}</td>
                        <td className="p-2 text-emerald-700">{signPrefixAr(sums.allowances)}{fmt(sums.allowances)}</td>
                        <td className="p-2 text-emerald-700">{signPrefixAr(sums.overtime)}{fmt(sums.overtime)}</td>
                        <td className="p-2 text-emerald-700">{signPrefixAr(sums.bonuses)}{fmt(sums.bonuses)}</td>
                        <td className="p-2 text-rose-700">-{fmt(sums.absLate)}</td>
                        <td className="p-2 text-rose-700">-{fmt(sums.penalties)}</td>
                        <td className="p-2 text-rose-700">-{fmt(sums.advLoans)}</td>
                        <td className="p-2 text-indigo-800">{fmt(sums.nextMonth)}</td>
                        <td className="p-2">-{fmt(sums.insurance)}</td>
                        <td className="p-2">-{fmt(sums.tax)}</td>
                        <td className="p-2 text-amber-800">{t("ui.p1Egp_2", { p1: fmt(sums.remaining) })}</td>
                      </tr>
                    </tfoot>
                  );
                })()}
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              {/* One print button per dialog: this second one carried the same
                  label as the one above and did the same thing. */}
              <button
                type="button"
                onClick={() => setSelectedRunDetails(null)}
                className="px-4 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg text-xs font-semibold"
              >
                {t("ui.close")}
              </button>
            </div>
          </div>
        </FormModal>
        );
      })()}

      {/* MODAL 3: REQUEST ADVANCE                      */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showAdvanceModal}
        onClose={() => {
          setShowAdvanceModal(false);
          setEditingAdvanceId(null);
          setRuleWarn(null);
          advRequestIdRef.current = null;
        }}
        title={editingAdvanceId ? t("ui.editTheAdvance") : t("ui.recordAndRequestAnAdvance")}
      >
        <form noValidate onSubmit={(e) => handleRequestAdvance(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "advance" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleRequestAdvance(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.employee_2")}</label>
            <SearchableSelect
              value={advEmployeeId}
              onChange={(empId) => {
                setAdvEmployeeId(empId);
                setAdvTreasuryId(pickDefaultTreasuryId(empId));
              }}
              options={employeeSelectOptions}
              placeholder={t("ui.chooseTheEmployee_4")}
              searchPlaceholder={t("ui.searchByEmployeeNameOr")}
              required
            />
          </div>

          {advTreasuryOptions.length > 0 && (
            <div>
              <label htmlFor="treasuryPaid" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.treasuryPaid")}</label>
              <select id="treasuryPaid"
                value={advTreasuryId}
                onChange={(e) => setAdvTreasuryId(e.target.value)}
                className="w-full border rounded-lg p-2.5 text-sm bg-white"
              >
                <option value="">
                  {(() => {
                    const defId = advEmployeeId ? pickDefaultTreasuryId(advEmployeeId) : "";
                    const defTr = treasuries.find((tr) => tr.id === defId);
                    return defTr
                      ? t("ui.theDefaultTreasuryP1P2", { p1: defTr.name, p2: formatNumberAr(defTr.currentBalance) })
                      : t("ui.theCompanySDefaultTreasury");
                  })()}
                </option>
                {advTreasuryOptions.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {t("ui.p1P2Egp", { p1: treasuryOptionLabel(tr, treasuryOwnerNames), p2: formatNumberAr(tr.currentBalance) })}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-gray-500 mt-1">
                {t("ui.paymentIsAllowedEvenIf")}
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="advanceAmountEgp" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.advanceAmountEgp")}</label>
              <input id="advanceAmountEgp"
                type="number"
                step="0.01"
                min="0.01"
                value={advAmount}
                onChange={(e) => setAdvAmount(e.target.value)}
                required
                placeholder={t("ui.example1500")}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
              {(() => {
                const emp = employees.find((e) => e.id === advEmployeeId);
                const pct = settings?.maxAdvancePercentOfSalary;
                if (!emp || !pct) return null;
                const max = (emp.baseSalary * pct) / 100;
                return (
                  <p className="text-[11px] text-gray-500 mt-1">
                    {t("ui.maximumAllowedP1EgpP2", { p1: formatNumberAr(max), p2: pct })}
                  </p>
                );
              })()}
            </div>
            <div>
              <label htmlFor="advanceAndPaymentDate" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.advanceAndPaymentDate")}</label>
              <DateField id="advanceAndPaymentDate"
                value={advRequestDate}
                onChange={(iso) => setAdvRequestDate(iso)}
                required
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.deductionMonthFromThePayroll")}</label>
              <SearchableSelect
                value={String(advMonth)}
                onChange={(v) => setAdvMonth(parseInt(v))}
                options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: t("ui.monthP1", { p1: i + 1 }) }))}
                placeholder={t("ui.month_2")}
                searchPlaceholder={t("ui.search")}
              />
            </div>
            <div>
              <label htmlFor="deductionYear" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.deductionYear")}</label>
              <input id="deductionYear"
                type="number"
                value={advYear}
                onChange={(e) => setAdvYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="reasonForTheAdvanceRequest" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.reasonForTheAdvanceRequest")}</label>
            <input id="reasonForTheAdvanceRequest"
              type="text"
              value={advReason}
              onChange={(e) => setAdvReason(e.target.value)}
              placeholder={t("ui.exampleAnUrgentPersonalSituation")}
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowAdvanceModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              {t("ui.cancel")}
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? t("ui.saving") : (editingAdvanceId ? t("ui.saveTheEdit") : t("ui.recordAndRequestTheAdvance"))}
            </button>
          </div>
        </form>
      </FormModal>

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 4: VIEW ADVANCE DETAILS                 */}
      {/* ───────────────────────────────────────────── */}
      {selectedAdvanceDetails && (() => {
        const adv = selectedAdvanceDetails;
        const empName = adv.Employee?.fullNameAr || adv.Employee?.fullName || "-";
        const companyName = adv.Company?.nameAr || adv.Company?.name || "";
        const linkedPeriod = adv.PayrollItem?.PayrollRun?.Period;
        const statusMap: Record<string, string> = {
          PENDING: t("ui.notPaid"),
          APPROVED: t("ui.activeAndScheduledForDeduction"),
          DEDUCTING: t("ui.beingDeducted"),
          COMPLETED: adv.payrollItemId ? t("ui.settledByThePayrollRun") : t("ui.settledInCash"),
          REJECTED: t("ui.cancelled"),
        };
        return (
          <FormModal
            open={true}
            onClose={() => setSelectedAdvanceDetails(null)}
            title={t("ui.advanceDetailsP1", { p1: empName })}
          >
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-gray-50 p-3 rounded-xl border border-gray-200">
                <div>
                  <span className="text-gray-500 block">{t("ui.employee")}</span>
                  <span className="font-bold text-gray-900">{empName}</span>
                  <span className="block text-[11px] text-gray-500">{t("ui.codeP1", { p1: adv.Employee?.code })}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">{t("ui.amount")}</span>
                  <span className="font-extrabold text-blue-700 text-sm">{t("ui.p1Egp_2", { p1: formatNumberAr(adv.amount) })}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">{t("ui.status")}</span>
                  <span className="font-bold text-gray-800">{statusMap[adv.status] || adv.status}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">{t("ui.targetDeductionMonth")}</span>
                  <span className="font-semibold text-gray-800">{t("ui.monthP1P2_2", { p1: adv.deductMonth, p2: adv.deductYear })}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">{t("ui.advanceDate")}</span>
                  <span className="font-semibold text-gray-800">
                    {new Date(adv.requestDate || adv.createdAt).toLocaleDateString("ar-EG-u-nu-latn")}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">{t("ui.paymentDate")}</span>
                  <span className="font-semibold text-gray-800">
                    {adv.disbursedAt ? new Date(adv.disbursedAt).toLocaleDateString("ar-EG-u-nu-latn") : t("ui.notPaidYet")}
                  </span>
                </div>
                {companyName && (
                  <div>
                    <span className="text-gray-500 block">{t("ui.company_3")}</span>
                    <span className="font-semibold text-gray-800">{companyName}</span>
                  </div>
                )}
                {adv.Employee?.Department && (
                  <div>
                    <span className="text-gray-500 block">{t("ui.department_3")}</span>
                    <span className="font-semibold text-gray-800">{adv.Employee.Department.nameAr || adv.Employee.Department.name}</span>
                  </div>
                )}
                {linkedPeriod && (
                  <div>
                    <span className="text-gray-500 block">{t("ui.payrollRunItWasDeducted")}</span>
                    <span className="font-bold text-emerald-700">{t("ui.monthP1P2_2", { p1: linkedPeriod.month, p2: linkedPeriod.year })}</span>
                  </div>
                )}
              </div>

              <div className="bg-white p-3 rounded-xl border border-gray-200">
                <span className="text-gray-500 block mb-1 font-semibold">{t("ui.reasonAndNotes")}</span>
                <p className="text-gray-800 leading-relaxed">{adv.reason || "—"}</p>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-gray-800">{t("ui.relatedTreasuryVouchersAndMovements")}</h5>
                {adv.treasuryTransactions && adv.treasuryTransactions.length > 0 ? (
                  <div className="border border-gray-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-gray-100 text-gray-700 border-b">
                        <tr>
                          <th className="p-2 text-start">{t("ui.voucherNumber")}</th>
                          <th className="p-2 text-start">{t("ui.type")}</th>
                          <th className="p-2 text-start">{t("ui.treasury")}</th>
                          <th className="p-2 text-start">{t("ui.amount")}</th>
                          <th className="p-2 text-start">{t("ui.date")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {adv.treasuryTransactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="p-2 font-mono font-semibold text-gray-800">{tx.voucherNumber}</td>
                            <td className="p-2">
                              {tx.reversedTransactionId
                                ? t("ui.reversalVoucher")
                                : tx.voucherType === "PAYMENT"
                                  ? t("ui.advancePaymentVoucher")
                                  : t("ui.repaymentReceiptVoucher")}
                            </td>
                            <td className="p-2">{tx.treasury?.name || "—"}</td>
                            <td className={`p-2 font-bold ${tx.direction === "OUT" ? "text-rose-600" : "text-emerald-600"}`}>
                              {t("ui.p1P2Egp_2", { p1: tx.direction === "OUT" ? "-" : "+", p2: formatNumberAr(tx.amount) })}
                            </td>
                            <td className="p-2 text-gray-600">
                              {new Date(tx.transactionDate).toLocaleDateString("ar-EG-u-nu-latn")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-gray-500 bg-gray-50 p-3 rounded-lg border border-gray-100">
                    {t("ui.noTreasuryMovementsAreLinked")}
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedAdvanceDetails(null)}
                  className="px-4 py-1.5 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-lg text-xs font-semibold"
                >
                  {t("ui.close")}
                </button>
              </div>
            </div>
          </FormModal>
        );
      })()}

      {/* ───────────────────────────────────────────── */}
      {/* MODAL 7: ADD BONUS MODAL                      */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showBonusModal}
        onClose={() => { setShowBonusModal(false); setRuleWarn(null); }}
        title={t("ui.addABonusOrIncentive")}
      >
        <form noValidate onSubmit={(e) => handleCreateBonus(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "bonus" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleCreateBonus(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.employee_2")}</label>
            <SearchableSelect
              value={bonusEmployeeId}
              onChange={setBonusEmployeeId}
              options={employeeSelectOptions}
              placeholder={t("ui.chooseTheEmployee_4")}
              searchPlaceholder={t("ui.searchByEmployeeNameOr")}
              required
            />
          </div>

          <div>
            <label htmlFor="bonusTitleItem" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.bonusTitleItem")}</label>
            <input id="bonusTitleItem"
              type="text"
              value={bonusTitle}
              onChange={(e) => setBonusTitle(e.target.value)}
              required
              placeholder={t("ui.exampleProductionAndExcellenceIncentive")}
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="calculationMethod" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.calculationMethod")}</label>
              <select id="calculationMethod"
                value={bonusCalcType}
                onChange={(e) => setBonusCalcType(e.target.value as BonusCalcType)}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="FIXED_AMOUNT">{t("ui.aFixedAmountEgp")}</option>
                <option value="PERCENTAGE_OF_BASIC">{t("ui.aPercentageOfTheBasic")}</option>
              </select>
            </div>
            <div>
              {bonusCalcType === "FIXED_AMOUNT" ? (
                <>
                  <label htmlFor="amountEgp" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.amountEgp")}</label>
                  <input id="amountEgp"
                    type="number"
                    step="0.01"
                    value={bonusAmount}
                    onChange={(e) => setBonusAmount(e.target.value)}
                    required
                    placeholder={t("ui.example500")}
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              ) : (
                <>
                  <label htmlFor="percentage" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.percentage")}</label>
                  <input id="percentage"
                    type="number"
                    step="0.1"
                    value={bonusPercentage}
                    onChange={(e) => setBonusPercentage(e.target.value)}
                    required
                    placeholder={t("ui.example10")}
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="paymentMonth" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.paymentMonth")}</label>
              <select id="paymentMonth"
                value={bonusMonth}
                onChange={(e) => setBonusMonth(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {t("ui.monthP1", { p1: m })}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="year-3" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.year")}</label>
              <input id="year-3"
                type="number"
                value={bonusYear}
                onChange={(e) => setBonusYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="notesReasonForThePayment" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.notesReasonForThePayment")}</label>
            <input id="notesReasonForThePayment"
              type="text"
              value={bonusReason}
              onChange={(e) => setBonusReason(e.target.value)}
              placeholder={t("ui.exampleCompletingExceptionalMaintenanceWork")}
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowBonusModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              {t("ui.cancel")}
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? t("ui.saving") : t("ui.recordTheBonus")}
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
        title={t("ui.recordAPenaltyOrAdministrative")}
      >
        <form noValidate onSubmit={(e) => handleCreatePenalty(e)} className="space-y-4">
          <RuleWarningBanner
            messages={ruleWarn?.kind === "penalty" ? ruleWarn.messages : []}
            busy={ruleBusy}
            onContinue={() => handleCreatePenalty(undefined, true)}
            onDismiss={() => setRuleWarn(null)}
          />
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.employee_2")}</label>
            <SearchableSelect
              value={penaltyEmployeeId}
              onChange={setPenaltyEmployeeId}
              options={employeeSelectOptions}
              placeholder={t("ui.chooseTheEmployee_4")}
              searchPlaceholder={t("ui.searchByEmployeeNameOr")}
              required
            />
          </div>

          <div>
            <label htmlFor="penaltyTitle" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.penaltyTitle")}</label>
            <input id="penaltyTitle"
              type="text"
              value={penaltyTitle}
              onChange={(e) => setPenaltyTitle(e.target.value)}
              required
              placeholder={t("ui.exampleAOneDayAdministrative")}
              className="w-full border rounded-lg p-2.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="deductionMethod" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.deductionMethod")}</label>
              <select id="deductionMethod"
                value={penaltyCalcType}
                onChange={(e) => setPenaltyCalcType(e.target.value as PenaltyCalcType)}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="DAILY_RATE">{t("ui.deductANumberOfWorking")}</option>
                <option value="FIXED_AMOUNT">{t("ui.aDirectCashAmountEgp")}</option>
              </select>
            </div>
            <div>
              {penaltyCalcType === "DAILY_RATE" ? (
                <>
                  <label htmlFor="numberOfDaysDeducted" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.numberOfDaysDeducted")}</label>
                  <input id="numberOfDaysDeducted"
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
                  <label htmlFor="amountDeductedEgp" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.amountDeductedEgp")}</label>
                  <input id="amountDeductedEgp"
                    type="number"
                    step="0.01"
                    value={penaltyAmount}
                    onChange={(e) => setPenaltyAmount(e.target.value)}
                    required
                    placeholder={t("ui.example300")}
                    className="w-full border rounded-lg p-2.5 text-sm"
                  />
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="deductionMonth_2" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.deductionMonth_2")}</label>
              <select id="deductionMonth_2"
                value={penaltyMonth}
                onChange={(e) => setPenaltyMonth(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>
                    {t("ui.monthP1", { p1: m })}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="year-4" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.year")}</label>
              <input id="year-4"
                type="number"
                value={penaltyYear}
                onChange={(e) => setPenaltyYear(parseInt(e.target.value))}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="reasonForTheAdministrativePenalty" className="block text-xs font-semibold text-gray-700 mb-1">{t("ui.reasonForTheAdministrativePenalty")}</label>
            <textarea id="reasonForTheAdministrativePenalty"
              value={penaltyReason}
              onChange={(e) => setPenaltyReason(e.target.value)}
              required
              rows={2}
              placeholder={t("ui.describeTheViolationAndThe")}
              className="w-full border rounded-lg p-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowPenaltyModal(false)}
              className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50"
            >
              {t("ui.cancel")}
            </button>
            <button
              type="submit"
              disabled={ruleBusy}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-lg text-sm font-semibold shadow-sm"
            >
              {ruleBusy ? t("ui.saving") : t("ui.recordThePenalty")}
            </button>
          </div>
        </form>
      </FormModal>

      <FormModal
        open={Boolean(printRunTarget)}
        onClose={() => { if (!printRunBusy) setPrintRunTarget(null); }}
        title={t("ui.printThePayrollRun")}
      >
        <div className="space-y-4 text-sm">
          <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900">
            {t("ui.printingUsesTheDataOf")}
          </p>
          <div>
            <label htmlFor="printScope" className="mb-1 block text-sm font-medium text-slate-700">{t("ui.printScope")}</label>
            <select id="printScope"
              value={printRunScope}
              onChange={(e) => setPrintRunScope(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="__current__">{t("ui.theCurrentCompanyOnly")}</option>
              {Array.from(new Map(
                runs
                  .filter((r) => r.Period?.month === printRunTarget?.Period?.month && r.Period?.year === printRunTarget?.Period?.year)
                  .filter((r) => r.companyId && r.companyId !== printRunTarget?.companyId)
                  .map((r) => [r.companyId, r.Company?.nameAr || r.Company?.name || r.companyId] as const),
              ).entries()).map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
              <option value="__all__">{t("ui.allCompaniesTogether")}</option>
            </select>
            <p className="mt-1 text-xs text-gray-500">{t("ui.eachCompanyComesOutOn")}</p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPrintRunTarget(null)} disabled={printRunBusy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">{t("ui.back")}</button>
            <button type="button" onClick={() => void handleRowPrintConfirmed()} disabled={printRunBusy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
              {printRunBusy ? t("ui.preparingThePrint_2") : t("ui.print")}
            </button>
          </div>
        </div>
      </FormModal>

      <FormModal
        open={Boolean(cancelTarget)}
        onClose={() => { if (!cancelBusy) { setCancelTarget(null); setCancelReason(""); setCancelError(""); setCancelErrorCode(""); } }}
        title={t("ui.cancelP1", { p1: cancelTarget?.label ?? t("ui.thePayrollRun") })}
      >
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <p className="font-semibold">{t("ui.whatWillHappenExactly")}</p>
            <ul className="mt-1 list-disc space-y-1 pe-5">
              <li>{t("ui.theAccrualEntryCreatedWhen")}</li>
              <li>{t("ui.theAdvancesDeductedInThe")}</li>
              <li>{t("ui.advanceInstalmentsMarkedPaidGo")}</li>
              <li>{t("ui.theRunItselfStaysIn")}</li>
            </ul>
          </div>
          <div>
            <label htmlFor="reasonForCancelling" className="mb-1 block text-sm font-medium text-slate-700">{t("ui.reasonForCancelling")} <span className="text-rose-600">*</span></label>
            <textarea id="reasonForCancelling"
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder={t("ui.exampleItWasCalculatedFor")}
            />
          </div>
          {cancelError && (
            <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-rose-900">
              <p className="font-semibold">مش هينفع يتلغى دلوقتي</p>
              <p className="mt-1 whitespace-pre-line">{cancelError}</p>
              {cancelErrorCode === "PAYROLL_ALREADY_PAID" && (
                <button
                  type="button"
                  onClick={() => void handleCancelRun(true)}
                  disabled={cancelBusy}
                  className="mt-2 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                >
                  اعكس صرف الكشف وكمّل الإلغاء
                </button>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setCancelTarget(null); setCancelReason(""); setCancelError(""); setCancelErrorCode(""); }} disabled={cancelBusy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
              {t("ui.back")}
            </button>
            <button type="button" onClick={() => void handleCancelRun()} disabled={cancelBusy} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
              {cancelBusy ? t("ui.cancelling") : t("ui.cancelTheRun")}
            </button>
          </div>
        </div>
      </FormModal>
      <GuardedDeleteDialog
        open={Boolean(rowDelete)}
        title={rowDelete?.kind === "penalty" ? t("ui.deleteThePenaltyPermanently") : t("ui.deleteTheBonusPermanently")}
        subject={rowDelete?.label ? t("ui.recordP1", { p1: rowDelete.label }) : undefined}
        consequences={[
          t("ui.theRecordWillBeRemoved"),
          t("ui.itWillNotBeCounted"),
        ]}
        confirmLabel={t("ui.deletePermanently")}
        busyLabel={t("ui.deleting")}
        placeholder={t("ui.exampleItWasRecordedTwice")}
        busy={rowDeleteBusy}
        onCancel={() => { setRowDelete(null); setRowDeleteReason(""); }}
        onConfirm={(reason) => void handleRowDelete(reason)}
      />
    </div>
  );
}
