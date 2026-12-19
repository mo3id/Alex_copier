"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useI18n } from "@/i18n/context";
import PrinterLoader from "@/components/PrinterLoader";
import { errorMessage } from "@/lib/prisma-errors";
import { formatEgyptDateISO, getEgyptMonth, getEgyptYear } from "@/lib/datetime";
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
import { printHtmlDocument } from "@/lib/print-document";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import {
  canApprovePayrollRun, canLockPayrollRun,
  isPayrollMonthUnfinished,
  latestPeriodEmployeeCount,
  payrollStatusLabel,
  sumCalculatedPayrollNet,
  sumDisbursedPayrollNet,
} from "@/lib/payroll-status";
import { formatNumberAr, formatNumberByLocale } from "@/lib/format-number";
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
  disbursementMethod?: string | null;
  Period: PayrollPeriod;
  Company?: PayrollCompanyRef | null;
  _count: { Items: number };
}

interface PayrollPeriod {
  id: string;
  month: number;
  year: number;
  status: string;
}

interface PayrollCompanyRef {
  id: string;
  name: string;
  nameAr: string | null;
}

/** GET /api/hr/payroll/[id] -> `include: { Period: true, Company, Items: { include: { Employee } } }` */
interface PayrollRunDetail {
  id: string;
  companyId: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  Period: PayrollPeriod;
  Company?: PayrollCompanyRef | null;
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
  advanceScheduledNextMonth?: number;
  deferredAdvanceAmount?: number;
  scheduledAdvancesAmount?: number;
  remainingAdvanceLoanBalance?: number;
  Employee: HREmployeeRef;
}

/** GET /api/hr/advances -> Employee includes Department, JobTitle, PayrollItem, TreasuryTransactions. */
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
function escHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtNum(value: unknown): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("ar-EG", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function buildPayrollPrintHtml(runs: PayrollRunDetail[]): string {
  const sections = runs
    .map((run, idx) => {
      const companyName = run.Company?.nameAr || run.Company?.name || "شركة";
      const month = run.Period?.month ?? "-";
      const year = run.Period?.year ?? "-";
      const status = payrollStatusLabel(run.status);
      const items = Array.isArray(run.Items) ? run.Items : [];

      const totals = items.reduce(
        (acc, item) => {
          acc.basic += Number(item.basicSalary || 0);
          acc.allowances += Number(item.allowancesAmount || 0);
          acc.overtime += Number(item.overtimeAmount || 0);
          acc.bonuses += Number(item.bonusesAmount || 0);
          acc.absenceLate += Number(item.absenceAmount || 0) + Number(item.lateAmount || 0);
          acc.penalties += Number(item.penaltiesAmount || 0);
          acc.advLoans += Number(item.advancesAmount || 0) + Number(item.loansAmount || 0);
          acc.nextMonth += Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0);
          acc.insurance += Number(item.employeeInsuranceAmount || 0);
          acc.tax += Number(item.taxAmount || 0);
          acc.net += Number(item.netSalary || 0);
          acc.remaining += Number(item.remainingAdvanceLoanBalance || 0);
          return acc;
        },
        { basic: 0, allowances: 0, overtime: 0, bonuses: 0, absenceLate: 0, penalties: 0, advLoans: 0, nextMonth: 0, insurance: 0, tax: 0, net: 0, remaining: 0 }
      );

      const rows = items
        .map((item, i) => {
          const name = item.Employee?.fullNameAr || item.Employee?.fullName || "-";
          const code = item.Employee?.code ? ` <span class="muted">(${escHtml(item.Employee.code)})</span>` : "";
          const absenceLate = Number(item.absenceAmount || 0) + Number(item.lateAmount || 0);
          const advLoans = Number(item.advancesAmount || 0) + Number(item.loansAmount || 0);
          const nextMonth = Number(item.advanceScheduledNextMonth ?? item.deferredAdvanceAmount ?? item.scheduledAdvancesAmount ?? 0);
          const remaining = Number(item.remainingAdvanceLoanBalance || 0);
          return `<tr>
            <td class="c">${i + 1}</td>
            <td class="name">${escHtml(name)}${code}</td>
            <td>${fmtNum(item.basicSalary)}</td>
            <td>${fmtNum(item.allowancesAmount)}</td>
            <td>${fmtNum(item.overtimeAmount)}</td>
            <td>${fmtNum(item.bonusesAmount)}</td>
            <td>${fmtNum(absenceLate)}</td>
            <td>${fmtNum(item.penaltiesAmount)}</td>
            <td>${fmtNum(advLoans)}</td>
            <td>${fmtNum(nextMonth)}</td>
            <td>${fmtNum(item.employeeInsuranceAmount)}</td>
            <td>${fmtNum(item.taxAmount)}</td>
            <td class="net">${fmtNum(item.netSalary)}</td>
            <td>${fmtNum(remaining)}</td>
          </tr>`;
        })
        .join("");

      const emptyRow = `<tr><td colspan="14" class="c muted">لا يوجد موظفون في هذا الكشف</td></tr>`;

      return `<section class="sheet ${idx < runs.length - 1 ? "page-break" : ""}">
        <header class="head">
          <div>
            <h1>كشف المرتبات</h1>
            <div class="meta"><strong>الشركة:</strong> ${escHtml(companyName)}</div>
            <div class="meta"><strong>الشهر:</strong> ${escHtml(fmtNum(month))} / ${escHtml(fmtNum(year))}</div>
            <div class="meta"><strong>حالة الكشف:</strong> ${escHtml(status)}</div>
          </div>
          <div class="meta left">
            <div><strong>عدد الموظفين:</strong> ${fmtNum(items.length)}</div>
            <div><strong>تاريخ الطباعة:</strong> ${escHtml(new Date().toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo", day: "numeric", month: "long", year: "numeric" }))}</div>
          </div>
        </header>
        <table>
          <thead>
            <tr>
              <th class="c">#</th>
              <th>الموظف</th>
              <th>الأساسي</th>
              <th>البدلات</th>
              <th>الإضافي</th>
              <th>الحوافز</th>
              <th>غياب/تأخير</th>
              <th>جزاءات</th>
              <th>السلف</th>
              <th>مجدول للشهر القادم</th>
              <th>تأمين</th>
              <th>ضريبة</th>
              <th>الصافي</th>
              <th>المتبقي سلف بعد الشهر</th>
            </tr>
          </thead>
          <tbody>${rows || emptyRow}</tbody>
          <tfoot>
            <tr class="totals">
              <td colspan="2">الإجمالي</td>
              <td>${fmtNum(totals.basic)}</td>
              <td>${fmtNum(totals.allowances)}</td>
              <td>${fmtNum(totals.overtime)}</td>
              <td>${fmtNum(totals.bonuses)}</td>
              <td>${fmtNum(totals.absenceLate)}</td>
              <td>${fmtNum(totals.penalties)}</td>
              <td>${fmtNum(totals.advLoans)}</td>
              <td>${fmtNum(totals.nextMonth)}</td>
              <td>${fmtNum(totals.insurance)}</td>
              <td>${fmtNum(totals.tax)}</td>
              <td class="net">${fmtNum(totals.net)}</td>
              <td>${fmtNum(totals.remaining)}</td>
            </tr>
          </tfoot>
        </table>
        <div class="signs">
          <div class="sign">المعد: ____________________</div>
          <div class="sign">المراجع: ____________________</div>
          <div class="sign">الاعتماد: ____________________</div>
        </div>
      </section>`;
    })
    .join("");

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"/>
  <title>كشف المرتبات</title>
  <style>
    @page { size: A4 landscape; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, Tahoma, sans-serif; color: #000; background: #fff; font-size: 11px; direction: rtl; }
    .sheet { width: 100%; }
    .page-break { page-break-after: always; break-after: page; }
    .head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; border-bottom: 2px solid #000; padding-bottom: 8px; margin-bottom: 10px; }
    h1 { margin: 0 0 4px; font-size: 20px; }
    .meta { margin: 2px 0; font-size: 12px; }
    .meta.left { text-align: left; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #000; padding: 4px 3px; vertical-align: middle; text-align: center; word-wrap: break-word; }
    th { background: #f2f2f2; font-weight: 700; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    tr { page-break-inside: avoid; break-inside: avoid; }
    td.name, th:nth-child(2) { text-align: right; }
    td.name { font-weight: 600; white-space: nowrap; }
    /* The employee column is the one a reader scans; give it room instead of
       wrapping a name over three lines inside a narrow cell. */
    th:nth-child(2), td.name { min-width: 42mm; }
    .c { text-align: center; width: 28px; }
    .net { font-weight: 700; }
    .totals td { font-weight: 700; background: #f2f2f2; }
    .muted { color: #444; font-weight: 400; }
    .signs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-top: 18px; }
    .sign { border-top: 1px solid #000; padding-top: 6px; font-size: 12px; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style></head><body>${sections}</body></html>`;
}

export default function ComprehensivePayrollPage() {
  const { dir, locale, t } = useI18n();
  const confirmAction = useConfirm();
  const { canAct } = usePermissions();
  const canDeleteRun = canAct("hrPayroll", "delete");
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const askReason = useReasonConfirm();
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
          label: `\u2066${emp.code}\u2069 - ${emp.fullNameAr || emp.fullName} (الأساسي: ${formatNumberAr(emp.baseSalary || 0)} ج.م)`,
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
      toastError("فشل تحميل كشوف الرواتب");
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
      toastError("فشل تحميل بيانات السلف");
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
    if (tab === "loans") void fetchAdvances();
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
      fetch("/api/hr/departments"),
      // The payroll lock is refused until the payroll accounts are linked, and
      // that refusal is easy to miss as a toast. Load the gap with the runs so
      // the screen says it before anyone presses lock.
      fetch("/api/hr/settings"),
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
        if (settingsRes.ok) {
          const settingsData = await settingsRes.json().catch(() => ({}));
          setSettings(settingsData.settings ?? null);
          setAccounts(settingsData.accounts ?? []);
          setMappingValidation(settingsData.mappingValidation ?? null);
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

  const handleCalculatePayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    // A blank company used to fall back to the actor's home company on the
    // server, so a run could land on a real company while the screen said
    // "all available companies". When the user can pick, they must pick.
    if (companyOptions.length > 1 && !calcCompanyId) {
      toastError("اختر الشركة المطلوب احتساب كشفها");
      return;
    }
    if (calcScopeType !== "MONTHLY" && !calcScopeId) {
      toastError(calcScopeType === "DEPT" ? "اختر القسم المطلوب" : "اختر الموظف المطلوب");
      return;
    }
    const scope = calcScopeType === "MONTHLY" ? undefined : `${calcScopeType}:${calcScopeId}`;
    const unfinished = isPayrollMonthUnfinished(Number(calcMonth), Number(calcYear), {
      month: getEgyptMonth(),
      year: getEgyptYear(),
    });
    const scopeText =
      calcScopeType === "DEPT"
        ? "لموظفي القسم المحدد (باستثناء من تم احتسابهم في الكشف الشهري)"
        : calcScopeType === "EMP"
          ? "للموظف المحدد (باستثناء من تم احتسابه في الكشف الشهري)"
          : "لجميع الموظفين النشطين";
    // The sentence said "all active employees" even when the dialog was set to
    // one company, so it promised a scope it was not going to run.
    const chosenCompany = companyOptions.find((c) => c.id === calcCompanyId);
    const companyText = chosenCompany
      ? ` في شركة «${chosenCompany.nameAr || chosenCompany.name}»`
      : "";
    const ok = await confirmAction({
      title: unfinished ? "تحذير: الشهر لم ينته بعد" : "تأكيد احتساب كشف الرواتب",
      message: unfinished
        ? `شهر ${calcMonth}/${calcYear} لم ينته بعد، فالحضور والجزاءات والسلف فيه غير مكتملة وقد يخرج الكشف بأرقام غير نهائية. يمكنك المتابعة وإعادة الاحتساب لاحقاً قبل القفل. هل تريد المتابعة؟`
        : `سيتم احتساب كشف رواتب شهر ${calcMonth}/${calcYear} ${scopeText}${companyText}. الاحتساب لا يقفل الكشف ولا يصرف شيئاً. هل تريد المتابعة؟`,
      confirmLabel: "بدء الاحتساب",
    });
    if (!ok) return;
    startTransition(async () => {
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
        if (!res.ok) throw new Error(data.error || "فشل احتساب كشف الرواتب");

        toastSuccess("تم احتساب كشف الرواتب بنجاح");
        setShowCalcModal(false);
        notifyDataChanged(["hr", "treasury"]);
        fetchRuns();
      } catch (err) {
        toastError(errorMessage(err, "حدث خطأ غير متوقع"));
      }
    });
  };

  const ocPost = async (body: Record<string, unknown>) => {
    const res = await fetch("/api/hr/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "حدث خطأ غير متوقع");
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
      toastError(ocType === "EMP" ? "اختار الموظف الأول" : "اختار القسم الأول");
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
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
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
      toastSuccess("تم احتساب الكشف الاستثنائي بنجاح");
      setShowOffCycle(false);
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setOcBusy(false);
    }
  };

  /** Approve a calculated run: the step that makes it lockable. */
  const handleApproveRun = async (runId: string) => {
    const ok = await confirmAction({
      title: "اعتماد كشف الرواتب",
      message:
        "سيتم اعتماد الكشف المحسوب. الاعتماد لا يقفل الكشف ولا يصرف شيئاً، لكنه الخطوة التي تسمح بقفله وترحيله بعد المراجعة. هل تريد المتابعة؟",
      confirmLabel: "اعتماد",
    });
    if (!ok) return;
    try {
      const res = await fetch("/api/hr/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", runId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل اعتماد الكشف");
      toastSuccess("تم اعتماد كشف الرواتب — تقدر تقفله وترحّله دلوقتي");
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleLockRun = async (runId: string) => {
    const ok = await confirmAction({
      title: "قفل كشف الرواتب",
      message:
        "سيتم قفل الكشف نهائياً (استحقاق)، وتحديث السلف المجدولة كمدفوعة، وتوليد القيد المحاسبي المتوازن في شجرة الحسابات. الصرف النقدي يتم بخطوة منفصلة بعد القفل. هل تريد المتابعة؟",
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

      setLockBlockedMessage(null);
      toastSuccess("تم قفل كشف الرواتب وتوليد القيد المحاسبي بنجاح!");
      notifyDataChanged(["hr", "treasury"]);
      fetchRuns();
    } catch (err) {
      const message = errorMessage(err, "حدث خطأ غير متوقع");
      setLockBlockedMessage(message);
      toastError(message);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    const run = runs.find((r) => r.id === runId);
    const periodLabel = run?.Period ? `شهر ${run.Period.month}/${run.Period.year}` : "";
    const companyLabel = run?.Company?.nameAr || run?.Company?.name || "";
    const countLabel = run ? `${run.employeeCount ?? run._count?.Items ?? 0} موظف` : "";
    const header = [
      periodLabel ? `حذف كشف ${periodLabel}` : "حذف كشف الرواتب",
      companyLabel ? `لشركة «${companyLabel}»` : "",
      countLabel ? `(${countLabel})` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const ok = await confirmAction({
      title: "حذف كشف الرواتب",
      message: `${header}\n\nسيتم حذف الكشف وكل بنوده نهائياً. لا يمكن حذف كشف مقفل. هل تريد المتابعة؟`,
      confirmLabel: "حذف",
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/hr/payroll/${runId}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      // A run that already posted its accrual is never erased, it is cancelled
      // with a reason. The refusal used to land as a toast with no way to act
      // on it, because the cancel button only rendered for approved runs — so a
      // draft run could not be removed at all. The refusal now opens the cancel
      // dialog on the run the user was trying to delete.
      if (res.status === 409 && data?.canCancel) {
        toastError(data.error || "الكشف ده ليه أثر مالي، فمش بيتمسح — بيتلغى ويرجع مسودة.");
        setCancelTarget({ id: runId, label: periodLabel || "الكشف" });
        setCancelReason("");
        return;
      }
      if (!res.ok) throw new Error(data.error || "فشل حذف الكشف");
      toastSuccess("تم حذف كشف الرواتب");
      notifyDataChanged(["hr"]);
      fetchRuns();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  // Printing from the row asks which company first: the same period can hold a
  // run per company, and the row itself only knows its own.
  // A refused lock must stay on the screen. As a toast it vanished with the
  // reason, and the accountant was left believing the month was closed.
  // The pre-check must ask about the same company the lock will ask about. The
  // settings-tab check answers for whichever company that tab is on, which is
  // how a run on a company without accounts used to fail with no warning.
  const [companyGaps, setCompanyGaps] = useState<Record<string, { name: string; missing: string[] }>>({});
  const [lockBlockedMessage, setLockBlockedMessage] = useState<string | null>(null);
  const [printRunTarget, setPrintRunTarget] = useState<PayrollRun | null>(null);
  const [printRunScope, setPrintRunScope] = useState("__current__");
  const [printRunBusy, setPrintRunBusy] = useState(false);

  const handleRowPrintConfirmed = async () => {
    if (!printRunTarget || printRunBusy) return;
    setPrintRunBusy(true);
    try {
      const detail = await fetchRunDetailById(printRunTarget.id);
      if (!detail) {
        toastError("تعذر جلب تفاصيل كشف الرواتب");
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

  const handleCancelRun = async () => {
    if (!cancelTarget) return;
    if (cancelReason.trim().length < 3) {
      toastError("اكتب سبب إلغاء الكشف الأول");
      return;
    }
    setCancelBusy(true);
    try {
      const res = await fetch(`/api/hr/payroll/${cancelTarget.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(data.error || "فشل إلغاء الكشف");
        return;
      }
      toastSuccess("اتلغى الكشف ورجع مسودة — كل أثره اترجع زي ما كان");
      setCancelTarget(null);
      setCancelReason("");
      await fetchRuns();
      notifyDataChanged(["hr", "treasury"]);
    } finally {
      setCancelBusy(false);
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
        setPrintCompanyId(fullRun?.companyId || "__current__");
      } else {
        toastError("تعذر جلب تفاصيل الكشف");
      }
    } catch {
      toastError("حدث خطأ في جلب التفاصيل");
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
          await printHtmlDocument(buildPayrollPrintHtml([base]), t("common.print"));
          return;
        }
      } else {
        targetRuns = samePeriodRuns.filter((r) => r.companyId === companyScope);
      }

      if (targetRuns.length === 0) {
        await printHtmlDocument(buildPayrollPrintHtml([base]), t("common.print"));
        return;
      }

      const details = await Promise.all(targetRuns.map((r) => fetchRunDetailById(r.id)));
      const okDetails = details.filter((d): d is PayrollRunDetail => Boolean(d && Array.isArray(d.Items)));
      if (okDetails.length !== targetRuns.length) {
        toastError("تعذر تجهيز بيانات الطباعة");
        return;
      }

      // Stable order: company name
      okDetails.sort((a, b) => {
        const an = a.Company?.nameAr || a.Company?.name || "";
        const bn = b.Company?.nameAr || b.Company?.name || "";
        return an.localeCompare(bn, "ar");
      });

      await printHtmlDocument(buildPayrollPrintHtml(okDetails), t("common.print"));
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ أثناء تجهيز الطباعة"));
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
    if (ruleBusy) return;
    if (!advEmployeeId) {
      toastError("يرجى اختيار الموظف أولاً");
      return;
    }
    const parsedAmount = parseFloat(advAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toastError("يرجى إدخال مبلغ سلفة صحيح أكبر من صفر");
      return;
    }
    if (!force) {
      const emp = employees.find((e) => e.id === advEmployeeId);
      const empName = emp ? emp.fullNameAr || emp.fullName : "";
      const resolvedTreasuryId = advTreasuryId || pickDefaultTreasuryId(advEmployeeId);
      const resolvedTreasury = treasuries.find((tr) => tr.id === resolvedTreasuryId);
      const treasurySummary = resolvedTreasury
        ? `${resolvedTreasury.name} (الرصيد: ${formatNumberByLocale(resolvedTreasury.currentBalance, locale)} ج.م)`
        : "الخزينة الافتراضية للشركة";
      const ok = await confirmAction({
        title: editingAdvanceId ? "تأكيد تعديل السلفة" : "تأكيد صرف السلفة",
        message: `${empName ? `الموظف: ${empName}\n` : ""}المبلغ: ${formatNumberByLocale(parsedAmount, locale)} ج.م\nسيتم الصرف من: ${treasurySummary}`,
        confirmLabel: editingAdvanceId ? "تأكيد التعديل" : "تأكيد الصرف",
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
      const sendAdvance = (extra: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string } = {}) =>
        fetch("/api/hr/advances", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(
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
        ), ...extra }),
      });
      let res = await sendAdvance();
      let data = await res.json().catch(() => ({}));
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
      if (!res.ok) throw new Error(data.error || (isEdit ? "فشل تعديل السلفة" : "فشل تسجيل السلفة"));

      advRequestIdRef.current = null;
      setRuleWarn(null);
      toastSuccess(isEdit ? "تم تعديل السلفة وتحديث الخزينة بنجاح" : "تم تسجيل السلفة وصرفها من الخزينة بنجاح");
      setShowAdvanceModal(false);
      setEditingAdvanceId(null);
      setAdvEmployeeId("");
      setAdvTreasuryId("");
      setAdvAmount("");
      setAdvReason("");
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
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
    const empName = adv.Employee?.fullNameAr || adv.Employee?.fullName || "الموظف";
    const ok = await confirmAction({
      title: "حذف السلفة",
      message: adv.disbursedAt
        ? `هل أنت متأكد من حذف السلفة بمبلغ (${formatNumberAr(adv.amount)} ج.م) للموظف (${empName})؟\n\nسيتم عكس أثر الصرف في الخزينة تلقائياً وحذف سجل السلفة نهائياً.`
        : `هل أنت متأكد من حذف السلفة للموظف (${empName})؟ لا يمكن التراجع عن الحذف.`,
      confirmLabel: "حذف",
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/hr/advances?id=${encodeURIComponent(adv.id)}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "فشل حذف السلفة");
      toastSuccess("تم حذف السلفة وعكس أثرها من الخزينة بنجاح");
      if (selectedAdvanceDetails?.id === adv.id) setSelectedAdvanceDetails(null);
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ أثناء حذف السلفة"));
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
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    }
  };

  const handleRepayAdvance = async (adv: Advance) => {
    const empName = adv.Employee?.fullNameAr || adv.Employee?.fullName || "الموظف";
    const ok = await confirmAction({
      title: "تسجيل سداد نقدي مباشر للسلفة",
      message: `هل أنت متأكد من تسجيل سداد نقدي مباشر للسلفة بمبلغ (${formatNumberAr(adv.amount)} ج.م) للموظف (${empName})؟\n\nسيتم توريد المبلغ للخزينة وإغلاق السلفة فورياً، ولن يتم خصمها من كشف الراتب الشهري لشهر ${adv.deductMonth}/${adv.deductYear}.`,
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

      toastSuccess(`تم تسجيل سداد السلفة (${formatNumberAr(adv.amount)} ج.م) نقداً وتوريده للخزينة بنجاح`);
      notifyDataChanged(["hr", "treasury"]);
      fetchAdvances();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ أثناء سداد السلفة"));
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
      message: "هل أنت متأكد من إلغاء هذه المكافأة؟ لن تُحتسب في كشف الرواتب.",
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
      message: "هل أنت متأكد من إلغاء هذا الجزاء؟ لن يُخصم في كشف الرواتب.",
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
      toastError("اكتب سبب الحذف الأول (٣ حروف على الأقل)");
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
        toastError(data.error || "فشل الحذف");
        return;
      }
      toastSuccess(rowDelete.kind === "bonus" ? "اتحذفت المكافأة نهائياً" : "اتحذف الجزاء نهائياً");
      setRowDelete(null);
      setRowDeleteReason("");
      await fetchBonusesAndPenalties();
    } catch (err) {
      toastError(errorMessage(err, "حدث خطأ غير متوقع"));
    } finally {
      setRowDeleteBusy(false);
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
            إدارة الرواتب والسلف والحوافز
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            منظومة مالية متكاملة لاحتساب الأجور، الخصومات التلقائية، السلف، والقيود المحاسبية.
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
            كشوف الرواتب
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
            السلف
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
              كشوفات وكشوف الرواتب الشهرية
            </h2>
            <div className="flex items-center gap-2">
              <RefreshButton onRefresh={fetchRuns} refreshing={loadingRuns} />
              <button
                onClick={() => setShowCalcModal(true)}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
              >
                <Calculator size={18} className="shrink-0" />
                احتساب كشف جديد
              </button>
              <button
                onClick={openOffCycle}
                className="inline-flex items-center gap-2 bg-white hover:bg-gray-50 text-blue-700 border border-blue-200 font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
              >
                <Calculator size={18} className="shrink-0" />
                كشف استثنائي
              </button>
            </div>
          </div>

          {Object.values(companyGaps).length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <AlertOctagon className="mt-0.5 shrink-0 text-amber-600" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-amber-900">
                    كشوف دي مش هتتقفل قبل ربط حسابات الرواتب في شركتها
                  </p>
                  {Object.entries(companyGaps).map(([id, gap]) => (
                    <div key={id} className="mt-1 text-xs text-amber-800">
                      <span className="font-semibold">{gap.name}</span>
                      {gap.missing.length > 0 && <span> — ناقص: {gap.missing.join("، ")}</span>}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => switchTab("settings")}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
                  >
                    اختار الحسابات من إعدادات الـ HR
                  </button>
                </div>
              </div>
            </div>
          )}

          {lockBlockedMessage && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
              <div className="flex items-start gap-3">
                <AlertOctagon className="mt-0.5 shrink-0 text-rose-600" size={20} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-rose-900">الكشف لم يتقفل — السبب ظاهر هنا لحد ما يتحل</p>
                  <p className="mt-1 whitespace-pre-line text-xs text-rose-800">{lockBlockedMessage}</p>
                  <button
                    type="button"
                    onClick={() => switchTab("settings")}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700"
                  >
                    اختار الحسابات من إعدادات الـ HR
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
                    كشف الرواتب مش هيتقفل قبل ربط الحسابات المحاسبية ({mappingValidation.missingAccounts.length} ناقصة)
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
                    اختار الحسابات من إعدادات الـ HR
                  </button>
                </div>
              </div>
            </div>
          )}

          <StatsCards
            columns={5}
            stats={[
              { label: "إجمالي الكشوفات", value: formatNumberByLocale(runs.length, locale), icon: <Banknote size={18} />, tone: "sky" },
              { label: "المشمولون في آخر شهر", value: formatNumberByLocale(latestPeriodEmployeeCount(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY")), locale), icon: <Users size={18} />, tone: "green" },
              { label: "الموظفون النشطون", value: formatNumberByLocale(employees.filter((employee) => employee.status === "ACTIVE").length, locale), icon: <Users size={18} />, tone: "green" },
              { label: "إجمالي الأجور المحتسبة (الكشوف الشهرية)", value: `${formatNumberByLocale(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY").reduce((sum, r) => sum + (r.totalGross || 0), 0), locale)} ج.م`, icon: <TrendingUp size={18} />, tone: "amber" },
              { label: "الصافي المحتسب للكشوف الشهرية (مصروف: " + formatNumberByLocale(sumDisbursedPayrollNet(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY")), locale) + ")", value: `${formatNumberByLocale(sumCalculatedPayrollNet(runs.filter((r) => !r.scopeKey || r.scopeKey === "MONTHLY")), locale)} ج.م`, icon: <Wallet size={18} />, tone: "emerald" },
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
                        لم يتم احتساب أي كشوف رواتب حتى الآن. اضغط &quot;احتساب كشف جديد&quot; للبدء.
                      </td>
                    </tr>
                  ) : (
                    runs.slice((runsPage - 1) * PAGE_SIZE, runsPage * PAGE_SIZE).map((r) => (
                      <tr key={r.id} className="hover:bg-gray-50 transition-colors">
                        <td className="p-3 font-bold text-gray-900">
                          شهر {r.Period?.month} / {r.Period?.year}
                          {r.scopeKey && r.scopeKey !== "MONTHLY" && (
                            <span className="ms-2 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                              {r.scopeKey.startsWith("EMP:") ? "استثنائي - موظف" : "استثنائي - قسم"}
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-medium text-gray-700">{r.employeeCount} موظف</td>
                        <td className="p-3 font-semibold text-emerald-600">{formatNumberByLocale(r.totalGross, locale)} ج.م</td>
                        <td className="p-3 font-semibold text-rose-600">{formatNumberByLocale(r.totalDeductions, locale)} ج.م</td>
                        <td className="p-3 font-extrabold text-blue-700">{formatNumberByLocale(r.totalNet, locale)} ج.م</td>
                        <td className="p-3">
                          {/* Every run states its status. The cell used to be
                              blank for anything that was not lockable, next to a
                              "غير مؤهل للقفل" note, so the user could not tell
                              what the run actually was. */}
                          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                            {payrollStatusLabel(r.status)}
                          </span>
                          {r.status === "LOCKED" && (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1 w-fit">
                              <Lock size={12} />
                              {payrollStatusLabel(r.status)}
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
                            <RowAction label={"عرض المفردات"} icon={<Eye size={18} />} onClick={() => handleViewRunDetails(r.id)} tone="primary" />
                            <RowAction label={"طباعة كشف الرواتب"} icon={<Printer size={18} />} onClick={() => { setPrintRunTarget(r); setPrintRunScope("__current__"); }} disabled={printingPayroll} />

                            {canApprovePayrollRun(r.status) && (
                              <button
                                onClick={() => handleApproveRun(r.id)}
                                className="px-3 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                                title="الخطوة اللي بتسمح بقفل الكشف"
                              >
                                <CheckCircle2 size={13} />
                                اعتماد
                              </button>
                            )}

                            {canLockPayrollRun(r.status) && (
                              <button
                                onClick={() => handleLockRun(r.id)}
                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center gap-1 transition-colors"
                              >
                                <Lock size={13} />
                                قفل وترحيل
                              </button>
                            )}

                            {r.status !== "LOCKED" && !canLockPayrollRun(r.status) && !canApprovePayrollRun(r.status) && (
                              <span className="text-xs text-gray-400" title="يجب أن يكون الكشف محسوباً ثم معتمداً قبل القفل">
                                غير مؤهل للقفل
                              </span>
                            )}

                            {canDeleteRun && (r.status === "LOCKED" || r.status === "APPROVED" || Boolean(r.disbursedAt)) && (
                              <button
                                onClick={() => {
                                  const period = r.Period ? `شهر ${r.Period.month}/${r.Period.year}` : "";
                                  setCancelTarget({ id: r.id, label: `كشف ${period}`.trim() });
                                  setCancelReason("");
                                }}
                                className="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-medium hover:bg-amber-100"
                                title="يرجّع الكشف مسودة ويصفّر كل أثره المحاسبي"
                              >
                                إلغاء الكشف
                              </button>
                            )}

                            {r.status !== "LOCKED" && canDeleteRun && (
                              <RowAction label={"حذف الكشف"} icon={<Trash2 size={16} />} onClick={() => handleDeleteRun(r.id)} tone="danger" />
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
      {/* TAB 2: ADVANCES (السلف)                       */}
      {/* ───────────────────────────────────────────── */}
      {activeTab === "loans" && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                <Coins size={20} className="text-blue-600" />
                السلف
              </h2>
              <p className="text-xs text-gray-500 mt-1">تسجيل ومتابعة سلف الموظفين وربطها المباشر بالخزينة وكشوف الرواتب.</p>
            </div>
            <div className="flex items-center gap-2">
              <RefreshButton onRefresh={fetchAdvances} refreshing={loadingAdvances} />
              <button
                onClick={openAddAdvanceModal}
                className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg text-sm shadow-sm"
              >
                <Plus size={16} />
                تسجيل سلفة جديدة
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
                          <span>آلية السلف الموحدة مع الخزينة والرواتب</span>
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
                            أي سلفة يتم تسجيلها من هنا أو من <b>الخزينة</b> تُصرف مباشرة وتُسجل في نفس اللحظة، ويتم خصمها تلقائياً عند قفل كشف الرواتب الشهري لتتحول حالتها إلى <b>«مسددة بالمرتب»</b>.
                          </p>
                        </div>
                        <div className="bg-white/85 p-3 rounded-lg border border-emerald-100 shadow-2xs">
                          <p className="font-bold text-emerald-900 flex items-center gap-1.5 mb-1 text-xs">
                            <Wallet size={14} className="text-emerald-600" />
                            2. السداد النقدي المباشر أو التعديل والإلغاء
                          </p>
                          <p className="text-gray-600 text-[11px] leading-relaxed">
                            يمكنك عرض تفاصيل السلفة أو تعديلها أو حذفها مع تحديث رصيد الخزينة آلياً قبل قفل الراتب، أو الضغط على <b>«سداد نقدي مباشر»</b> لتوريدها للخزينة وإغلاقها فورياً.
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
                      <span className="text-xs font-semibold text-gray-500">إجمالي السلف النشطة والمسددة</span>
                      <div className="p-2 bg-blue-50 text-blue-600 rounded-lg"><Coins size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-gray-900 mt-2">{formatNumberAr(totalAdvancesSum)} ج.م</p>
                    <span className="text-[11px] text-gray-500">{nonRejectedAdvances.length} سلفة فعالة</span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">سلف مجدولة للخصم</span>
                      <div className="p-2 bg-indigo-50 text-indigo-600 rounded-lg"><Calendar size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-indigo-700 mt-2">{formatNumberAr(activeAdvancesSum)} ج.م</p>
                    <span className="text-[11px] text-indigo-600 font-medium">{activeAdvancesCount} نشطة للخصم من الراتب</span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">سلف مسددة ومغلقة</span>
                      <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg"><CheckCircle2 size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-emerald-700 mt-2">{formatNumberAr(completedAdvancesSum)} ج.م</p>
                    <span className="text-[11px] text-emerald-600 font-medium">{completedAdvancesCount} مسددة بالمرتب أو نقداً</span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-gray-500">سلف ملغاة / معكوسة</span>
                      <div className="p-2 bg-rose-50 text-rose-600 rounded-lg"><Clock size={16} /></div>
                    </div>
                    <p className="text-xl font-bold text-rose-700 mt-2">{formatNumberAr(cancelledAdvancesSum)} ج.م</p>
                    <span className="text-[11px] text-rose-600 font-medium">لا تُخصم من الراتب</span>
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
                placeholder="ابحث باسم الموظف أو الكود أو سبب السلفة..."
                className="w-full ps-9 pe-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { key: "ALL", label: "الكل" },
                { key: "APPROVED", label: "نشطة للخصم" },
                { key: "COMPLETED", label: "مسددة" },
                { key: "REJECTED", label: "ملغاة / ملغي" },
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
                    <th className="p-3 text-start">الموظف</th>
                    <th className="p-3 text-start">مبلغ السلفة</th>
                    <th className="p-3 text-start">شهر الخصم وتاريخ السلفة</th>
                    <th className="p-3 text-start">السبب والملاحظات</th>
                    <th className="p-3 text-start">حالة السلفة والجدولة</th>
                    <th className="p-3 text-start">حالة الصرف والخزينة</th>
                    <th className="p-3 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredAdvances.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-500">
                        {advances.length === 0
                          ? "لا توجد سلف مسجلة حالياً."
                          : "لا توجد سلف مطابقة لمعايير البحث."}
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
                                  كود: {adv.Employee?.code}{" "}
                                  {adv.Employee?.Department
                                    ? `• ${adv.Employee.Department.nameAr || adv.Employee.Department.name}`
                                    : ""}
                                </span>
                              </div>
                            </td>
                            <td className="p-3 font-extrabold text-blue-700">{formatNumberAr(adv.amount)} ج.م</td>
                            <td className="p-3 font-semibold text-gray-800">
                              <div className="space-y-0.5">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar size={13} className="text-gray-500" />
                                  خصم شهر {adv.deductMonth} / {adv.deductYear}
                                </span>
                                {Array.isArray((adv as unknown as { Schedules?: Array<{ month: number; year: number; amount: number }> }).Schedules) &&
                                  ((adv as unknown as { Schedules?: Array<{ month: number; year: number; amount: number }> }).Schedules?.length ?? 0) > 1 && (
                                  <span className="block text-[11px] font-medium text-indigo-700">
                                    توزيع الخصم:{" "}
                                    {(adv as unknown as { Schedules: Array<{ month: number; year: number; amount: number }> }).Schedules
                                      .map((s) => `${s.month}/${s.year}: ${formatNumberByLocale(Number(s.amount), locale)} ج.م`)
                                      .join(" | ")}
                                  </span>
                                )}
                                <span className="block text-[11px] font-normal text-gray-500">
                                  التاريخ:{" "}
                                  {new Date(adv.requestDate || adv.createdAt).toLocaleDateString("ar-EG")}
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
                                  غير مصروفة
                                </span>
                              )}
                              {(adv.status === "APPROVED" || adv.status === "DEDUCTING") && (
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
                                    {adv.payrollItemId ? "تم الخصم بكشف الراتب" : "تم السداد نقداً للخزينة"}
                                  </span>
                                </div>
                              )}
                            </td>
                            <td className="p-3">
                              {adv.disbursedAt ? (
                                <div className="space-y-0.5">
                                  <span className="text-xs text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-flex items-center gap-1">
                                    <CheckCircle2 size={11} />
                                    تم الصرف ({new Date(adv.disbursedAt).toLocaleDateString("ar-EG")})
                                  </span>
                                  {activePayoutTx?.treasury?.name && (
                                    <span className="block text-[11px] text-gray-500">
                                      {activePayoutTx.treasury.name} • {activePayoutTx.voucherNumber}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-xs text-gray-400 bg-gray-50 px-2 py-0.5 rounded border border-gray-200">
                                  لم تُصرف بعد
                                </span>
                              )}
                            </td>
                            <td className="p-3 text-center">
                              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                                <RowAction label={"عرض تفاصيل السلفة وسندات الخزينة"} icon={<Eye size={14} />} onClick={() => setSelectedAdvanceDetails(adv)} />

                                {canEditAdv && (
                                  <button
                                    type="button"
                                    onClick={() => handleEditAdvance(adv)}
                                    className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded text-xs font-semibold inline-flex items-center gap-1"
                                    title="تعديل السلفة"
                                  >
                                    <Pencil size={12} />
                                    تعديل
                                  </button>
                                )}

                                {adv.status === "PENDING" && (
                                  <button
                                    type="button"
                                    onClick={() => handleAdvanceAction(adv.id, "disburse")}
                                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs font-semibold shadow-2xs"
                                  >
                                    تفعيل وصرف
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
                                        صرف من الخزينة
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleRepayAdvance(adv)}
                                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs font-bold inline-flex items-center gap-1 shadow-2xs"
                                      title="تسجيل سداد نقدي كاش وإغلاق السلفة دون خصمها من الراتب"
                                    >
                                      <Wallet size={13} />
                                      سداد نقدي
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
                                      title="إلغاء السلفة وعكس أثرها"
                                    >
                                      <XCircle size={12} />
                                      إلغاء
                                    </button>
                                  )}

                                {canDeleteAdv && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteAdvance(adv)}
                                    className="px-2 py-1 bg-red-100 hover:bg-red-200 text-red-700 rounded text-xs font-semibold inline-flex items-center gap-1"
                                    title="حذف السلفة نهائياً"
                                  >
                                    <Trash2 size={12} />
                                    حذف
                                  </button>
                                )}

                                {adv.status === "COMPLETED" && (
                                  <span className="text-xs text-emerald-600 font-bold inline-flex items-center gap-1">
                                    <CheckCircle2 size={14} />
                                    مسددة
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
                المكافآت والحوافز
              </button>
              <button
                onClick={() => setBonusesSubTab("penalties")}
                className={`px-4 py-2 rounded-md transition-all ${
                  bonusesSubTab === "penalties" ? "bg-white text-blue-700 shadow-sm" : "text-gray-600 hover:text-gray-900"
                }`}
              >
                الخصومات والجزاءات الإدارية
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
                        <td className="p-3 font-bold text-emerald-600">+{formatNumberAr(b.amount)} ج.م</td>
                        <td className="p-3 font-medium">شهر {b.targetMonth} / {b.targetYear}</td>
                        <td className="p-3">
                          {b.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">سجل قديم</span>}
                          {b.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">نشطة للإدراج بكشف الرواتب</span>}
                          {b.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">تم الصرف بالمرتب</span>}
                          {b.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">ملغاة</span>}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {(b.status === "PENDING" || b.status === "APPROVED") && (
                              <button
                                onClick={() => handleBonusAction(b.id, "cancel")}
                                className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-700 rounded text-xs font-semibold"
                              >
                                إلغاء
                              </button>
                            )}
                            {!b.payrollItemId && (
                              <button
                                onClick={() => { setRowDelete({ kind: "bonus", id: b.id, label: b.title }); setRowDeleteReason(""); }}
                                className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 rounded text-xs font-semibold"
                                title="حذف المكافأة نهائياً"
                              >
                                حذف
                              </button>
                            )}
                            {b.payrollItemId && (
                              <span className="text-[11px] text-gray-500">داخل كشف رواتب</span>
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
                        <td className="p-3 font-bold text-rose-600">-{formatNumberAr(p.amount)} ج.م</td>
                        <td className="p-3 font-medium">شهر {p.targetMonth} / {p.targetYear}</td>
                        <td className="p-3">
                          {p.status === "PENDING" && <span className="px-2 py-0.5 rounded text-xs bg-amber-50 text-amber-700 font-bold border border-amber-200">سجل قديم</span>}
                          {p.status === "APPROVED" && <span className="px-2 py-0.5 rounded text-xs bg-blue-50 text-blue-700 font-bold border border-blue-200">نشط للخصم بكشف الرواتب</span>}
                          {p.status === "COMPLETED" && <span className="px-2 py-0.5 rounded text-xs bg-emerald-50 text-emerald-700 font-bold border border-emerald-200">تم الخصم بالمرتب</span>}
                          {p.status === "REJECTED" && <span className="px-2 py-0.5 rounded text-xs bg-rose-50 text-rose-700 font-bold border border-rose-200">ملغي</span>}
                        </td>
                        <td className="p-3 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {(p.status === "PENDING" || p.status === "APPROVED") && (
                              <button
                                onClick={() => handlePenaltyAction(p.id, "cancel")}
                                className="px-2.5 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded text-xs font-semibold"
                              >
                                إلغاء
                              </button>
                            )}
                            {!p.payrollItemId && (
                              <button
                                onClick={() => { setRowDelete({ kind: "penalty", id: p.id, label: p.title }); setRowDeleteReason(""); }}
                                className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 rounded text-xs font-semibold"
                                title="حذف الجزاء نهائياً"
                              >
                                حذف
                              </button>
                            )}
                            {p.payrollItemId && (
                              <span className="text-[11px] text-gray-500">داخل كشف رواتب</span>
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
            <form noValidate onSubmit={handleSaveSettings} className="space-y-6">
              {/* Account Mapping Warning Banner if incomplete */}
              {mappingValidation && !mappingValidation.isValid && (
                <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-3">
                  <AlertOctagon className="text-amber-600 shrink-0 mt-0.5" size={20} />
                  <div>
                    <h4 className="font-bold text-amber-900 text-sm">
                      الرواتب مش هتتقفل قبل ما تختار الحسابات دي — {mappingValidation.missingAccounts.length} حسابات ناقصة:
                    </h4>
                    <p className="mt-1 text-xs font-medium text-amber-900">
                      اختار كل حساب من القائمة اللي تحت، واحفظ. بعد كده زرار القفل هيتشغّل.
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

              {/* Advances Caps */}
              <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                <h3 className="font-bold text-gray-900 text-base flex items-center gap-2 border-b pb-3">
                  <Coins className="text-amber-600" size={18} />
                  حدود وسقوف السلف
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
        title="احتساب كشف رواتب شهري جديد"
      >
        <form noValidate onSubmit={handleCalculatePayroll} className="space-y-4">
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

          <div className="space-y-3">
            {companyOptions.length > 1 && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">الشركة *</label>
                <select
                  value={calcCompanyId}
                  onChange={(e) => setCalcCompanyId(e.target.value)}
                  className="w-full border rounded-lg p-2.5 text-sm"
                >
                  <option value="">-- اختر الشركة --</option>
                  {companyOptions.map((c) => (
                    <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">نطاق الكشف</label>
              <select
                value={calcScopeType}
                onChange={(e) => {
                  setCalcScopeType(e.target.value as "MONTHLY" | "DEPT" | "EMP");
                  setCalcScopeId("");
                }}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="MONTHLY">الشهر كامل (جميع الموظفين النشطين)</option>
                <option value="DEPT">كشف خاص — قسم محدد</option>
                <option value="EMP">كشف خاص — موظف محدد</option>
              </select>
            </div>
            {calcScopeType === "DEPT" && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">القسم *</label>
                <select
                  value={calcScopeId}
                  onChange={(e) => setCalcScopeId(e.target.value)}
                  className="w-full border rounded-lg p-2.5 text-sm"
                >
                  <option value="">-- اختر القسم --</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.nameAr || d.name}</option>
                  ))}
                </select>
              </div>
            )}
            {calcScopeType === "EMP" && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">الموظف *</label>
                <SearchableSelect
                  value={calcScopeId}
                  onChange={(value) => {
                    setCalcScopeId(value);
                    const picked = employees.find((emp) => emp.id === value);
                    if (picked?.companyId) setCalcCompanyId(picked.companyId);
                  }}
                  options={employeeSelectOptions}
                  placeholder="اختر الموظف..."
                />
              </div>
            )}
          </div>

          <div className="p-3 bg-blue-50 border border-blue-100 rounded-lg text-xs text-blue-800 space-y-1">
            <p className="font-bold flex items-center gap-1">
              <CheckCircle2 size={14} />
              سيقوم النظام آلياً بـ:
            </p>
            <p>1. قراءة سجلات الحضور والبصمات لحساب ساعات العمل والإضافي والغياب والتأخير.</p>
            <p>2. إدراج السلف المجدول خصمها في هذا الشهر واستقطاعها من المرتب.</p>
            <p>3. إضافة الحوافز المعتمدة واستقطاع الجزاءات الإدارية الصادرة.</p>
            <p>4. احتساب حصص التأمينات الاجتماعية وضريبة كسب العمل.</p>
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

      {/* OFF-CYCLE PAYROLL RUN: scope, preview, confirm */}
      <FormModal open={showOffCycle} onClose={() => setShowOffCycle(false)} title="كشف رواتب استثنائي">
        <div className="space-y-4" dir="rtl">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">الشهر *</label>
              <select
                value={ocMonth}
                onChange={(e) => { setOcMonth(parseInt(e.target.value)); setOcPreview(null); }}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                  <option key={m} value={m}>شهر {m}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">السنة *</label>
              <input
                type="number"
                value={ocYear}
                onChange={(e) => { setOcYear(parseInt(e.target.value)); setOcPreview(null); }}
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
          </div>
          {companyOptions.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">الشركة</label>
              <select
                value={ocCompanyId}
                onChange={(e) => { setOcCompanyId(e.target.value); setOcPreview(null); }}
                className="w-full border rounded-lg p-2.5 text-sm"
              >
                <option value="">-- حسب الموظف أو القسم --</option>
                {companyOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.nameAr || c.name}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">النطاق *</label>
            <div className="flex gap-2">
              {(["EMP", "DEPT"] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => { setOcType(tp); setOcTargetId(""); setOcPreview(null); }}
                  className={`flex-1 px-3 py-2 rounded-lg text-sm font-semibold border ${ocType === tp ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 hover:bg-gray-50"}`}
                >
                  {tp === "EMP" ? "موظف واحد" : "قسم"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">{ocType === "EMP" ? "الموظف *" : "القسم *"}</label>
            {ocType === "EMP" ? (
              <SearchableSelect
                value={ocTargetId}
                onChange={(v: string) => { setOcTargetId(v); setOcPreview(null); }}
                options={employeeSelectOptions}
                placeholder="اختار الموظف"
              />
            ) : (
              <SearchableSelect
                value={ocTargetId}
                onChange={(v: string) => { setOcTargetId(v); setOcPreview(null); }}
                options={ocDepartments.map((d) => ({ value: d.id, label: `${d.name} (${d.employees} موظف)` }))}
                placeholder="اختار القسم"
              />
            )}
          </div>

          {ocPreview && (
            <div className="space-y-3">
              <div className="p-3 bg-emerald-50 border border-emerald-100 rounded-lg text-xs text-emerald-800">
                <p className="font-bold mb-1">سيتم احتساب ({formatNumberAr(ocPreview.included.length)})</p>
                {ocPreview.included.length === 0 && <p>مفيش موظفين هيتحسبوا.</p>}
                {ocPreview.included.map((e) => (
                  <p key={e.id}>{"\u2066"}{e.code}{"\u2069"} - {e.fullNameAr || e.fullName} ({formatNumberByLocale(e.baseSalary || 0, locale)} ج.م)</p>
                ))}
              </div>
              {ocPreview.excluded.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-100 rounded-lg text-xs text-amber-800">
                  <p className="font-bold mb-1">مستبعدون لأنهم داخل الكشف الشهري ({ocPreview.excluded.length})</p>
                  {ocPreview.excluded.map((e) => (
                    <p key={e.id}>{"\u2066"}{e.code}{"\u2069"} - {e.fullNameAr || e.fullName}</p>
                  ))}
                </div>
              )}
              <p className="text-xs text-gray-500">الاحتساب لا يقفل الكشف ولا يصرف أي مبلغ.</p>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowOffCycle(false)} className="px-4 py-2 border rounded-lg text-sm text-gray-600 hover:bg-gray-50">
              إلغاء
            </button>
            {!ocPreview ? (
              <button type="button" disabled={ocBusy} onClick={handleOffCyclePreview} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-semibold shadow-sm">
                {ocBusy ? "جاري التحميل..." : "معاينة"}
              </button>
            ) : (
              <button
                type="button"
                disabled={ocBusy || ocPreview.included.length === 0}
                onClick={handleOffCycleConfirm}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-lg text-sm font-semibold shadow-sm"
              >
                {ocBusy ? "جاري الحساب..." : "تأكيد واحتساب"}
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
          title={`تفاصيل كشف الرواتب - ${companyName ? companyName + " - " : ""}${selectedRunDetails.Period?.month} / ${selectedRunDetails.Period?.year}`}
        >
          <div className="space-y-4 max-h-[75vh] overflow-y-auto p-1">
            <div className="flex flex-col sm:flex-row gap-2 sm:items-end sm:justify-between bg-white border border-gray-200 rounded-xl p-3">
              <div className="flex-1 min-w-[220px]">
                <label className="block text-xs font-semibold text-gray-600 mb-1">تصفية حسب الشركة للطباعة</label>
                <select
                  value={printCompanyId}
                  onChange={(e) => setPrintCompanyId(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white"
                >
                  <option value={selectedRunDetails.companyId}>
                    {companyName || "الشركة الحالية"}
                  </option>
                  {uniqueCompanies.filter((c) => c.id !== selectedRunDetails.companyId).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                  {uniqueCompanies.length > 1 && (
                    <option value="__all__">كل الشركات معاً (كشف مستقل لكل شركة)</option>
                  )}
                </select>
              </div>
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
                {printingPayroll ? "جاري تجهيز الطباعة..." : "طباعة كشف الرواتب"}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-gray-50 p-3 rounded-xl border border-gray-200 text-xs">
              <div>
                <span className="text-gray-500">إجمالي الأجور:</span>
                <p className="font-extrabold text-emerald-600 text-sm">{fmt(selectedRunDetails.totalGross)} ج.م</p>
              </div>
              <div>
                <span className="text-gray-500">إجمالي الخصومات:</span>
                <p className="font-extrabold text-rose-600 text-sm">{fmt(selectedRunDetails.totalDeductions)} ج.م</p>
              </div>
              <div>
                <span className="text-gray-500">إجمالي الصافي:</span>
                <p className="font-extrabold text-blue-700 text-sm">{fmt(selectedRunDetails.totalNet)} ج.م</p>
              </div>
              <div>
                <span className="text-gray-500">الحالة:</span>
                <p className="font-bold text-gray-800 text-sm">{payrollStatusLabel(selectedRunDetails.status)}</p>
              </div>
            </div>

            <div className="border border-gray-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs min-w-[980px]">
                <thead className="bg-gray-100 text-gray-700 border-b">
                  <tr>
                    <th className="p-2 text-start">الموظف</th>
                    <th className="p-2 text-start">الصافي</th>
                    <th className="p-2 text-start">الأساسي</th>
                    <th className="p-2 text-start">البدلات</th>
                    <th className="p-2 text-start">الإضافي</th>
                    <th className="p-2 text-start">الحوافز</th>
                    <th className="p-2 text-start">غياب/تأخير</th>
                    <th className="p-2 text-start">جزاءات</th>
                    <th className="p-2 text-start">السلف</th>
                    <th className="p-2 text-start">مجدول للشهر القادم</th>
                    <th className="p-2 text-start">تأمين</th>
                    <th className="p-2 text-start">ضريبة</th>
                    <th className="p-2 text-start">المتبقي سلف بعد الشهر</th>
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
                      <td className="p-2 font-black text-blue-700 text-sm">{fmt(item.netSalary)} ج.م</td>
                      <td className="p-2 font-medium">{fmt(item.basicSalary)}</td>
                      <td className="p-2 text-emerald-600">+{fmt(item.allowancesAmount)}</td>
                      <td className="p-2 text-emerald-600">+{fmt(item.overtimeAmount)}</td>
                      <td className="p-2 text-emerald-600 font-bold">+{fmt(item.bonusesAmount)}</td>
                      <td className="p-2 text-rose-600">-{fmt(Number(item.absenceAmount || 0) + Number(item.lateAmount || 0))}</td>
                      <td className="p-2 text-rose-600 font-bold">-{fmt(item.penaltiesAmount)}</td>
                      <td className="p-2 text-rose-600 font-bold">-{fmt(Number(item.advancesAmount || 0) + Number(item.loansAmount || 0))}</td>
                      <td className="p-2 text-indigo-700 font-semibold">{fmt(nextMonth)}</td>
                      <td className="p-2 text-gray-600">-{fmt(item.employeeInsuranceAmount)}</td>
                      <td className="p-2 text-gray-600">-{fmt(item.taxAmount)}</td>
                      <td className="p-2 font-semibold text-amber-700">{fmt(remaining)} ج.م</td>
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
                        <td className="p-2">الإجمالي ({formatNumberAr(selectedRunDetails.Items.length)})</td>
                        <td className="p-2 text-blue-800">{fmt(sums.net)} ج.م</td>
                        <td className="p-2">{fmt(sums.basic)}</td>
                        <td className="p-2 text-emerald-700">+{fmt(sums.allowances)}</td>
                        <td className="p-2 text-emerald-700">+{fmt(sums.overtime)}</td>
                        <td className="p-2 text-emerald-700">+{fmt(sums.bonuses)}</td>
                        <td className="p-2 text-rose-700">-{fmt(sums.absLate)}</td>
                        <td className="p-2 text-rose-700">-{fmt(sums.penalties)}</td>
                        <td className="p-2 text-rose-700">-{fmt(sums.advLoans)}</td>
                        <td className="p-2 text-indigo-800">{fmt(sums.nextMonth)}</td>
                        <td className="p-2">-{fmt(sums.insurance)}</td>
                        <td className="p-2">-{fmt(sums.tax)}</td>
                        <td className="p-2 text-amber-800">{fmt(sums.remaining)} ج.م</td>
                      </tr>
                    </tfoot>
                  );
                })()}
              </table>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => handlePrintPayroll(selectedRunDetails)}
                disabled={printingPayroll}
                className="inline-flex items-center gap-2 px-4 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-semibold disabled:opacity-50"
              >
                <Printer size={14} />
                طباعة كشف الرواتب
              </button>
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
        title={editingAdvanceId ? "تعديل السلفة" : "تسجيل وطلب سلفة لموظف مباشرة"}
      >
        <form noValidate onSubmit={(e) => handleRequestAdvance(e)} className="space-y-4">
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
                <option value="">
                  {(() => {
                    const defId = advEmployeeId ? pickDefaultTreasuryId(advEmployeeId) : "";
                    const defTr = treasuries.find((tr) => tr.id === defId);
                    return defTr
                      ? `الخزينة الافتراضية (${defTr.name} — ${formatNumberAr(defTr.currentBalance)} ج.م)`
                      : "الخزينة الافتراضية للشركة";
                  })()}
                </option>
                {advTreasuryOptions.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    {treasuryOptionLabel(tr, treasuryOwnerNames)} ({formatNumberAr(tr.currentBalance)} ج.م)
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-gray-500 mt-1">
                يُسمح بالصرف حتى لو كان رصيد الخزينة غير كافٍ (يصبح بالسالب).
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">مبلغ السلفة (ج.م) *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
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
                    الحد الأقصى المسموح: {formatNumberAr(max)} ج.م ({pct}% من الراتب الأساسي)
                  </p>
                );
              })()}
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">تاريخ السلفة والصرف *</label>
              <input
                type="date"
                value={advRequestDate}
                onChange={(e) => setAdvRequestDate(e.target.value)}
                required
                className="w-full border rounded-lg p-2.5 text-sm"
              />
            </div>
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
              {ruleBusy ? "جاري الحفظ..." : (editingAdvanceId ? "حفظ التعديل" : "تسجيل وطلب السلفة")}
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
          PENDING: "غير مصروفة",
          APPROVED: "نشطة ومجدولة للخصم",
          DEDUCTING: "قيد الخصم",
          COMPLETED: adv.payrollItemId ? "مسددة بكشف الراتب" : "مسددة نقداً",
          REJECTED: "ملغاة / ملغي",
        };
        return (
          <FormModal
            open={true}
            onClose={() => setSelectedAdvanceDetails(null)}
            title={`تفاصيل السلفة: ${empName}`}
          >
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-gray-50 p-3 rounded-xl border border-gray-200">
                <div>
                  <span className="text-gray-500 block">الموظف</span>
                  <span className="font-bold text-gray-900">{empName}</span>
                  <span className="block text-[11px] text-gray-500">كود: {adv.Employee?.code}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">المبلغ</span>
                  <span className="font-extrabold text-blue-700 text-sm">{formatNumberAr(adv.amount)} ج.م</span>
                </div>
                <div>
                  <span className="text-gray-500 block">الحالة</span>
                  <span className="font-bold text-gray-800">{statusMap[adv.status] || adv.status}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">شهر الخصم المستهدف</span>
                  <span className="font-semibold text-gray-800">شهر {adv.deductMonth} / {adv.deductYear}</span>
                </div>
                <div>
                  <span className="text-gray-500 block">تاريخ السلفة</span>
                  <span className="font-semibold text-gray-800">
                    {new Date(adv.requestDate || adv.createdAt).toLocaleDateString("ar-EG")}
                  </span>
                </div>
                <div>
                  <span className="text-gray-500 block">تاريخ الصرف</span>
                  <span className="font-semibold text-gray-800">
                    {adv.disbursedAt ? new Date(adv.disbursedAt).toLocaleDateString("ar-EG") : "لم تُصرف بعد"}
                  </span>
                </div>
                {companyName && (
                  <div>
                    <span className="text-gray-500 block">الشركة</span>
                    <span className="font-semibold text-gray-800">{companyName}</span>
                  </div>
                )}
                {adv.Employee?.Department && (
                  <div>
                    <span className="text-gray-500 block">القسم</span>
                    <span className="font-semibold text-gray-800">{adv.Employee.Department.nameAr || adv.Employee.Department.name}</span>
                  </div>
                )}
                {linkedPeriod && (
                  <div>
                    <span className="text-gray-500 block">كشف الراتب المخصوم به</span>
                    <span className="font-bold text-emerald-700">شهر {linkedPeriod.month} / {linkedPeriod.year}</span>
                  </div>
                )}
              </div>

              <div className="bg-white p-3 rounded-xl border border-gray-200">
                <span className="text-gray-500 block mb-1 font-semibold">السبب والملاحظات</span>
                <p className="text-gray-800 leading-relaxed">{adv.reason || "—"}</p>
              </div>

              <div className="space-y-2">
                <h5 className="font-bold text-gray-800">سندات وحركات الخزينة المرتبطة</h5>
                {adv.treasuryTransactions && adv.treasuryTransactions.length > 0 ? (
                  <div className="border border-gray-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-gray-100 text-gray-700 border-b">
                        <tr>
                          <th className="p-2 text-start">رقم السند</th>
                          <th className="p-2 text-start">النوع</th>
                          <th className="p-2 text-start">الخزينة</th>
                          <th className="p-2 text-start">المبلغ</th>
                          <th className="p-2 text-start">التاريخ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {adv.treasuryTransactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="p-2 font-mono font-semibold text-gray-800">{tx.voucherNumber}</td>
                            <td className="p-2">
                              {tx.reversedTransactionId
                                ? "سند عكس"
                                : tx.voucherType === "PAYMENT"
                                  ? "إذن صرف سلفة"
                                  : "إذن استلام سداد"}
                            </td>
                            <td className="p-2">{tx.treasury?.name || "—"}</td>
                            <td className={`p-2 font-bold ${tx.direction === "OUT" ? "text-rose-600" : "text-emerald-600"}`}>
                              {tx.direction === "OUT" ? "-" : "+"}
                              {formatNumberAr(tx.amount)} ج.م
                            </td>
                            <td className="p-2 text-gray-600">
                              {new Date(tx.transactionDate).toLocaleDateString("ar-EG")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-gray-500 bg-gray-50 p-3 rounded-lg border border-gray-100">
                    لا توجد حركات خزينة مرتبطة بهذه السلفة.
                  </p>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedAdvanceDetails(null)}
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
      {/* MODAL 7: ADD BONUS MODAL                      */}
      {/* ───────────────────────────────────────────── */}
      <FormModal
        open={showBonusModal}
        onClose={() => { setShowBonusModal(false); setRuleWarn(null); }}
        title="إضافة مكافأة أو حافز لموظف"
      >
        <form noValidate onSubmit={(e) => handleCreateBonus(e)} className="space-y-4">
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
        <form noValidate onSubmit={(e) => handleCreatePenalty(e)} className="space-y-4">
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

      <FormModal
        open={Boolean(printRunTarget)}
        onClose={() => { if (!printRunBusy) setPrintRunTarget(null); }}
        title="طباعة كشف الرواتب"
      >
        <div className="space-y-4 text-sm">
          <p className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900">
            هيتم الطباعة من بيانات الكشف اللي اخترته هو نفسه، مش من الفلتر اللي على الشاشة.
          </p>
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">نطاق الطباعة</label>
            <select
              value={printRunScope}
              onChange={(e) => setPrintRunScope(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="__current__">الشركة الحالية بس</option>
              {Array.from(new Map(
                runs
                  .filter((r) => r.Period?.month === printRunTarget?.Period?.month && r.Period?.year === printRunTarget?.Period?.year)
                  .filter((r) => r.companyId && r.companyId !== printRunTarget?.companyId)
                  .map((r) => [r.companyId, r.Company?.nameAr || r.Company?.name || r.companyId] as const),
              ).entries()).map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
              <option value="__all__">كل الشركات معاً</option>
            </select>
            <p className="mt-1 text-xs text-gray-500">كل شركة بتطلع في كشف منفصل في نفس الصفحة.</p>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setPrintRunTarget(null)} disabled={printRunBusy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">رجوع</button>
            <button type="button" onClick={() => void handleRowPrintConfirmed()} disabled={printRunBusy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
              {printRunBusy ? "جارٍ تجهيز الطباعة…" : "طباعة"}
            </button>
          </div>
        </div>
      </FormModal>

      <FormModal
        open={Boolean(cancelTarget)}
        onClose={() => { if (!cancelBusy) { setCancelTarget(null); setCancelReason(""); } }}
        title={`إلغاء ${cancelTarget?.label ?? "كشف الرواتب"}`}
      >
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
            <p className="font-semibold">اللي هيحصل بالظبط:</p>
            <ul className="mt-1 list-disc space-y-1 pe-5">
              <li>قيد الاستحقاق اللي اتولد وقت القفل هيتشال، وكمان قيد الصرف لو الرواتب اتصرفت.</li>
              <li>السلف اللي اتخصمت في الكشف هترجع مستحقة زي ما كانت، والقسط اللي اتأجل لشهر جاي هيرجع مكانه.</li>
              <li>أقساط السلف اللي اتعلّمت مدفوعة هترجع «مستحقة»، والحوافز والجزاءات هتتشال من الكشف.</li>
              <li>الكشف نفسه هيفضل موجود بحالة «مسودة» ومش هيتمسح، وتقدر تحسبه من جديد.</li>
            </ul>
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium text-slate-700">سبب الإلغاء <span className="text-rose-600">*</span></label>
            <textarea
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              placeholder="مثال: اتحسب على موظفين الشركة الغلط"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setCancelTarget(null); setCancelReason(""); }} disabled={cancelBusy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
              رجوع
            </button>
            <button type="button" onClick={() => void handleCancelRun()} disabled={cancelBusy} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
              {cancelBusy ? "جارٍ الإلغاء…" : "إلغاء الكشف"}
            </button>
          </div>
        </div>
      </FormModal>
      <GuardedDeleteDialog
        open={Boolean(rowDelete)}
        title={rowDelete?.kind === "penalty" ? "حذف الجزاء نهائياً" : "حذف المكافأة نهائياً"}
        subject={rowDelete?.label ? `السجل: ${rowDelete.label}` : undefined}
        consequences={[
          "السجل هيتشال من القائمة نهائياً، مش هيفضل في السجل كملغي.",
          "مش هيتحسب في أي كشف رواتب، ولو كان جوه كشف النظام هيرفض الحذف ويطلب إلغاء الكشف الأول.",
        ]}
        confirmLabel="حذف نهائي"
        busyLabel="جارٍ الحذف…"
        placeholder="مثال: اتسجلت مرتين بالغلط على نفس الموظف"
        busy={rowDeleteBusy}
        onCancel={() => { setRowDelete(null); setRowDeleteReason(""); }}
        onConfirm={(reason) => void handleRowDelete(reason)}
      />
    </div>
  );
}
