/**
 * Comprehensive Payroll Service
 *
 * Implements end-to-end payroll calculations and atomic transactional lock:
 * - Dynamic config-driven calculations via HrSetting (Zero hardcoding)
 * - Automatic deduction of due LoanInstallments and EmployeeAdvances
 * - Inclusion of approved EmployeeBonuses and EmployeePenalties
 * - Configurable Social Insurance & progressive Income Tax
 * - Strict Idempotency (safe re-calculation without duplication)
 * - Atomic Transactional Lock with complete rollback on failure
 * - Automatic Balanced Journal Entry generation
 * - Detailed Audit Trail (payrollItemId populated on all resolved records)
 */
import { postPayrollRunJournal, PAYROLL_JE_REF } from "@/lib/hr-payroll-journal";
import { ensureStandardAccounts } from "@/lib/chart-of-accounts";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { prisma } from "@/lib/prisma";
import { auditTransaction, auditEntryDeletion } from "@/lib/audit";
import { postTreasuryTransaction, requireCompanyTreasury, reverseTreasuryTransaction } from "@/lib/treasury";
import { getCompanyHrSettings, validatePayrollAccountMapping, DEFAULT_TAX_BRACKETS } from "./hr-settings-service";
import { PayrollItemFlag } from "@/generated/prisma/client";
import { canLockPayrollRun } from "@/lib/payroll-status";
import { formatNumberAr } from "@/lib/format-number";
import { claimAudit, recordAudit } from "@/lib/audit";
import { reverseJournalEntryById } from "@/lib/journal-reversal";

/**
 * A refusal the person is meant to read, not a crash. Without a type of its own
 * every refusal came back as 500 and the screen showed it as a server failure
 * instead of the sentence that says what to do next.
 */
export class PayrollRefusal extends Error {
  status: number;
  code: string;
  constructor(message: string, code: string, status = 409) {
    super(message);
    this.name = "PayrollRefusal";
    this.code = code;
    this.status = status;
  }
}

export interface CalculatePayrollOptions {
  companyId: string;
  month: number;
  year: number;
  actorId?: string;
  /** Off-cycle run: { type: "EMP" | "DEPT", id } or "EMP:<id>". Omit for the monthly run. */
  scope?: unknown;
}

/** The label an accountant reads on the payroll journal, not a cuid. */
function payrollRunJournalLabel(month: number, year: number, scopeKey: string): string {
  return scopeKey === "MONTHLY" ? `شهر ${month}/${year}` : `شهر ${month}/${year} — كشف استثنائي`;
}

/**
 * Progressive income tax calculator based on configured tax brackets.
 */
export function calculateAnnualTax(
  taxableIncome: number,
  brackets: Array<{ minAnnual: number; maxAnnual: number; rate: number }>
): number {
  if (taxableIncome <= 0) return 0;
  let tax = 0;

  for (const b of brackets) {
    if (taxableIncome > b.minAnnual) {
      const taxableInBracket = Math.min(taxableIncome, b.maxAnnual) - b.minAnnual;
      tax += taxableInBracket * b.rate;
    }
  }

  return Math.round(tax * 100) / 100;
}

export const calculateTaxForTaxableIncome = calculateAnnualTax;

/**
 * The two social-insurance shares for one employee, from the company's policy.
 *
 * The contribution is charged on the insured wage: the basic salary, held
 * between the policy's floor and its ceiling. A switched-off policy contributes
 * nothing. Both shares are rounded to the piastre so the accrual entry balances
 * to the cent.
 */
export function computeSocialInsurance(
  policy: {
    insuranceEnabled?: boolean | null;
    insuranceEmployeeRate?: number | null;
    insuranceCompanyRate?: number | null;
    insuranceMinSalary?: number | null;
    insuranceMaxSalary?: number | null;
  },
  basicSalary: number,
): { employee: number; company: number } {
  if (!policy?.insuranceEnabled) return { employee: 0, company: 0 };
  const basic = Math.max(0, Number(basicSalary) || 0);
  const floor = Math.max(0, Number(policy.insuranceMinSalary) || 0);
  const ceiling = Number(policy.insuranceMaxSalary) || 0;
  let insuredWage = Math.max(basic, floor);
  if (ceiling > 0) insuredWage = Math.min(insuredWage, ceiling);
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    employee: round((insuredWage * (Number(policy.insuranceEmployeeRate) || 0)) / 100),
    company: round((insuredWage * (Number(policy.insuranceCompanyRate) || 0)) / 100),
  };
}

export async function calculateMonthlyPayroll(
  companyId: string,
  month: number,
  year: number,
  actorId?: string
) {
  return calculatePayrollRun({ companyId, month, year, actorId });
}

export type OffCycleScope = { type: "EMP" | "DEPT"; id: string };

/** Accepts { type, id } or "EMP:<id>" / "DEPT:<id>"; null means the monthly run. */
export function parseOffCycleScope(raw: unknown): OffCycleScope | null {
  if (!raw) return null;
  let type: unknown;
  let id: unknown;
  if (typeof raw === "string") [type, id] = raw.split(":");
  else if (typeof raw === "object") ({ type, id } = raw as Record<string, unknown>);
  if ((type !== "EMP" && type !== "DEPT") || typeof id !== "string" || !id.trim()) {
    throw new Error("نطاق الكشف غير صالح: لازم تحدد موظف أو قسم");
  }
  return { type, id: id.trim() };
}

/** Read-only preview of an off-cycle run: who would be calculated and who is skipped. */
export async function previewOffCycleRun(options: { companyId: string; month: number; year: number; scope: unknown }) {
  const { companyId, month, year } = options;
  const scope = parseOffCycleScope(options.scope);
  if (!scope) throw new Error("حدد موظف أو قسم للكشف الاستثنائي");
  const period = await prisma.payrollPeriod.findUnique({ where: { companyId_month_year: { companyId, month, year } } });
  const monthly = period
    ? await prisma.payrollRun.findMany({
        where: { companyId, periodId: period.id, scopeKey: "MONTHLY" },
        select: { status: true, Items: { select: { employeeId: true } } },
      })
    : [];
  const inMonthly = new Set(monthly.flatMap((r) => r.Items.map((i) => i.employeeId)));
  const emps = await prisma.employee.findMany({
    where: {
      companyId,
      status: "ACTIVE",
      ...(scope.type === "EMP" ? { id: scope.id } : { departmentId: scope.id }),
    },
    select: { id: true, code: true, fullName: true, fullNameAr: true, baseSalary: true },
    orderBy: { code: "asc" },
  });
  return {
    included: emps.filter((e) => !inMonthly.has(e.id)),
    excluded: emps.filter((e) => inMonthly.has(e.id)),
  };
}

/** Departments of a company with their active employee counts, for the scope picker. */
export async function listPayrollScopeDepartments(companyId: string) {
  const deps = await prisma.department.findMany({
    where: { companyId },
    select: { id: true, name: true, nameAr: true, _count: { select: { Employees: true } } },
    orderBy: { name: "asc" },
  });
  return deps.map((d) => ({ id: d.id, name: d.nameAr || d.name, employees: d._count.Employees }));
}

export async function calculatePayrollRun(options: CalculatePayrollOptions) {
  const { companyId, month, year, actorId } = options;
  const scope = parseOffCycleScope(options.scope);
  const scopeKey = scope ? `${scope.type}:${scope.id}` : "MONTHLY";

  if (!month || month < 1 || month > 12) throw new Error("رقم الشهر غير صالح (1-12)");
  if (!year || year < 2000 || year > 2100) throw new Error("السنة غير صالحة");

  const periodStart = new Date(year, month - 1, 1);
  const periodEnd = new Date(year, month, 0, 23, 59, 59, 999);

  // 1. Find or create PayrollPeriod
  let period = await prisma.payrollPeriod.findUnique({
    where: { companyId_month_year: { companyId, month, year } },
  });

  if (!period) {
    period = await prisma.payrollPeriod.create({
      data: {
        companyId,
        month,
        year,
        startDate: periodStart,
        endDate: periodEnd,
      },
    });
  }

  // 2. Check if a PayrollRun already exists for this period
  const existingRun = await prisma.payrollRun.findUnique({
    where: { companyId_periodId_scopeKey: { companyId, periodId: period.id, scopeKey } },
  });

  if (existingRun && existingRun.status === "LOCKED") {
    throw new Error(`كشف رواتب شهر ${month}/${year} مقفل ومصروف بالفعل ولا يمكن إعادة احتسابه`);
  }

  // 3. Load HR policy settings (Zero hardcoding)
  const settings = await getCompanyHrSettings(companyId);
  const taxBrackets = settings.taxBrackets ?? DEFAULT_TAX_BRACKETS;

  // 4. Load Active Employees with recurring salary components
  // Off-cycle runs cover one employee or department and skip anyone already in
  // the monthly run. The monthly run in turn skips anyone paid off-cycle.
  const otherRuns = await prisma.payrollRun.findMany({
    where: { companyId, periodId: period.id, scopeKey: scope ? "MONTHLY" : { not: "MONTHLY" } },
    select: { Items: { select: { employeeId: true } } },
  });
  const excludedIds = otherRuns.flatMap((r) => r.Items.map((i) => i.employeeId));

  // One employee named explicitly is a request for that employee. Applying the
  // "already paid elsewhere" exclusion to them produced an empty run: the
  // scope was stored as EMP:<id>, the employee was skipped, and the run was
  // saved with zero employees and zero totals. Say so instead.
  if (scope?.type === "EMP" && excludedIds.includes(scope.id)) {
    throw new Error(
      `الموظف مصروف بالفعل في كشف آخر لشهر ${month}/${year}. افتح ذلك الكشف أو اعكسه قبل احتسابه من جديد`,
    );
  }

  const employees = await prisma.employee.findMany({
    where: {
      companyId,
      status: "ACTIVE",
      ...(scope?.type === "EMP"
        ? { id: scope.id }
        : excludedIds.length
          ? { id: { notIn: excludedIds } }
          : {}),
      ...(scope?.type === "DEPT" ? { departmentId: scope.id } : {}),
    },
    include: {
      SalaryComponents: {
        where: { isActive: true },
        include: { SalaryComponent: true },
      },
    },
  });

  // 5. Load Attendance records in period
  const attendanceRecords = await prisma.dailyAttendanceRecord.findMany({
    where: {
      date: { gte: periodStart, lte: periodEnd },
      Employee: { companyId },
    },
  });

  // 6. Load due Loan Installments for the period (exclude cancelled/rejected loans)
  const loanInstallments = await prisma.loanInstallment.findMany({
    where: {
      status: "PENDING_PAY",
      dueDate: { lte: periodEnd },
      Loan: { companyId, status: { in: ["APPROVED", "DEDUCTING"] } },
    },
    include: { Loan: { select: { employeeId: true } } },
  });

    // 7. Load pending Advance Schedules for this month/year (monthly cap/carry-over)
  type AdvanceScheduleRow = { id: string; advanceId: string; companyId: string; employeeId: string; month: number; year: number; amount: number; status: string; payrollItemId: string | null; createdAt: Date; updatedAt: Date; Advance: { id: string; employeeId?: string; amount?: number; createdAt: Date; status?: string } };
  const advSchedApi = (prisma as unknown as { employeeAdvanceSchedule?: { findMany: (args: unknown) => Promise<unknown[]> } }).employeeAdvanceSchedule;
  const advanceSchedules = (advSchedApi ? await advSchedApi.findMany({
    where: {
      companyId,
      status: "PENDING",
      month,
      year,
      Advance: { status: { in: ["APPROVED", "DEDUCTING"] } },
    },
    include: { Advance: { select: { id: true, employeeId: true, amount: true, createdAt: true } } },
    orderBy: [{ Advance: { createdAt: "asc" } }, { createdAt: "asc" }],
  }) : []) as unknown as AdvanceScheduleRow[];
  // Legacy fallback: old advances without schedules
  const legacyAdvances = await prisma.employeeAdvance.findMany({
    where: { companyId, status: "APPROVED", deductMonth: month, deductYear: year, Schedules: { none: {} } },
    select: { id: true, employeeId: true, amount: true, createdAt: true },
  });
  for (const la of legacyAdvances) {
    advanceSchedules.push({
      id: `legacy-${la.id}`,
      advanceId: la.id,
      companyId,
      employeeId: la.employeeId,
      month,
      year,
      amount: la.amount,
      status: "PENDING" as const,
      payrollItemId: null,
      createdAt: la.createdAt,
      updatedAt: la.createdAt,
      Advance: { id: la.id, employeeId: la.employeeId, amount: la.amount, createdAt: la.createdAt },
    } as (typeof advanceSchedules)[number]);
  }

// 8. Load approved Bonuses for this month/year
  const bonuses = await prisma.employeeBonus.findMany({
    where: {
      companyId,
      status: "APPROVED",
      targetMonth: month,
      targetYear: year,
    },
  });

  // 9. Load approved Penalties for this month/year
  const penalties = await prisma.employeePenalty.findMany({
    where: {
      companyId,
      status: "APPROVED",
      targetMonth: month,
      targetYear: year,
    },
  });

  // 10. Process each employee
  const calculatedItems = employees.map((emp) => {
    const empAttendance = attendanceRecords.filter((a) => a.employeeId === emp.id);
    const empLoanInsts = loanInstallments.filter((li) => li.Loan.employeeId === emp.id);
    const empAdvSchedules = advanceSchedules.filter((a) => a.employeeId === emp.id);
    const empBonuses = bonuses.filter((b) => b.employeeId === emp.id);
    const empPenalties = penalties.filter((p) => p.employeeId === emp.id);

    const workedDays = empAttendance.filter((a) => ["PRESENT", "LATE", "EARLY_LEAVE"].includes(a.status)).length;
    const absentDays = empAttendance.filter((a) => a.status === "ABSENT").length;
    const lateDays = empAttendance.filter((a) => a.status === "LATE").length;
    const totalLateMinutes = empAttendance.reduce((sum, a) => sum + (a.lateMinutes || 0), 0);
    const totalOvertimeMinutes = empAttendance.reduce((sum, a) => sum + (a.overtimeMin || 0), 0);

    const basicSalary = emp.baseSalary;
    const dailyRate = settings.standardWorkingDays > 0 ? basicSalary / settings.standardWorkingDays : 0;
    const hourlyRate = settings.dailyWorkingHours > 0 ? dailyRate / settings.dailyWorkingHours : 0;
    const minuteRate = hourlyRate / 60;

    // Recurring allowances
    let allowancesAmount = 0;
    const itemComponents: Array<{
      salaryComponentId?: string | null;
      label: string;
      type: "ALLOWANCE" | "DEDUCTION";
      amount: number;
    }> = [];

    for (const sc of emp.SalaryComponents) {
      const val = sc.overrideValue ?? sc.SalaryComponent.defaultValue;
      if (sc.SalaryComponent.type === "ALLOWANCE") {
        allowancesAmount += val;
        itemComponents.push({
          salaryComponentId: sc.salaryComponentId,
          label: sc.SalaryComponent.name,
          type: "ALLOWANCE",
          amount: val,
        });
      } else if (sc.SalaryComponent.type === "DEDUCTION") {
        itemComponents.push({
          salaryComponentId: sc.salaryComponentId,
          label: sc.SalaryComponent.name,
          type: "DEDUCTION",
          amount: val,
        });
      }
    }

    // Overtime
    const overtimeHours = Math.round((totalOvertimeMinutes / 60) * 100) / 100;
    const overtimeAmount = Math.round(overtimeHours * hourlyRate * settings.overtimeWeekdayRate * 100) / 100;
    if (overtimeAmount > 0) {
      itemComponents.push({ label: "عمل إضافي (Overtime)", type: "ALLOWANCE", amount: overtimeAmount });
    }

    // Bonuses
    const bonusesAmount = Math.round(empBonuses.reduce((sum, b) => sum + b.amount, 0) * 100) / 100;
    for (const b of empBonuses) {
      itemComponents.push({ label: b.title || "حافز", type: "ALLOWANCE", amount: b.amount });
    }

    // Absence deduction
    const absenceAmount = Math.round(absentDays * dailyRate * settings.absenceDeductionMultiplier * 100) / 100;
    if (absenceAmount > 0) {
      itemComponents.push({ label: `خصم غياب (${absentDays} يوم)`, type: "DEDUCTION", amount: absenceAmount });
    }

    // Late deduction
    let lateDeductionAmount = 0;
    if (totalLateMinutes > settings.lateGraceMinutes) {
      const chargeableLateMin = totalLateMinutes - settings.lateGraceMinutes;
      lateDeductionAmount = Math.round(chargeableLateMin * minuteRate * 100) / 100;
      if (lateDeductionAmount > 0) {
        itemComponents.push({ label: `خصم تأخير (${chargeableLateMin} دقيقة)`, type: "DEDUCTION", amount: lateDeductionAmount });
      }
    }

    // Administrative Penalties
    const penaltiesAmount = Math.round(empPenalties.reduce((sum, p) => sum + p.amount, 0) * 100) / 100;
    for (const p of empPenalties) {
      itemComponents.push({ label: p.title || "جزاء إداري", type: "DEDUCTION", amount: p.amount });
    }

    // Advances (component pushed after net-never-negative cap below)
    let advancesAmount = Math.round(empAdvSchedules.reduce((sum: number, a: { amount: unknown }) => sum + Number(a.amount || 0), 0) * 100) / 100;

    // Loans
    const loansAmount = Math.round(empLoanInsts.reduce((sum, li) => sum + li.amount, 0) * 100) / 100;
    if (loansAmount > 0) {
      itemComponents.push({ label: "قسط قرض (Loan Installment)", type: "DEDUCTION", amount: loansAmount });
    }

    // Social insurance, read from the company's own policy. It used to be two
    // hard-coded zeros under a «disabled» comment: a company with 11% employee
    // and 18.75% company shares configured still paid every employee their full
    // gross and never booked the company's share as a cost. The contribution is
    // on the insured wage — the basic salary, held between the policy's floor and
    // ceiling — and only while the policy is switched on.
    const { employee: employeeInsuranceAmount, company: companyInsuranceAmount } = computeSocialInsurance(
      settings,
      basicSalary,
    );
    if (employeeInsuranceAmount > 0) {
      itemComponents.push({ label: "تأمينات اجتماعية (حصة الموظف)", type: "DEDUCTION", amount: employeeInsuranceAmount });
    }

    // Gross salary
    const grossSalary = Math.round((basicSalary + allowancesAmount + overtimeAmount + bonusesAmount) * 100) / 100;
    const totalEarnings = grossSalary;

    // Income Tax
    let taxAmount = 0;
    if (settings.taxEnabled) {
      const monthlyTaxableBase = grossSalary - employeeInsuranceAmount;
      const annualTaxableBase = monthlyTaxableBase * 12 - settings.taxPersonalExemption;
      if (annualTaxableBase > 0) {
        const annualTax = calculateAnnualTax(annualTaxableBase, taxBrackets);
        taxAmount = Math.round((annualTax / 12) * 100) / 100;
        if (taxAmount > 0) {
          itemComponents.push({ label: "ضريبة كسب العمل (Income Tax)", type: "DEDUCTION", amount: taxAmount });
        }
      }
    }

    let totalDeductions = Math.round(
      (absenceAmount +
        lateDeductionAmount +
        penaltiesAmount +
        advancesAmount +
        loansAmount +
        employeeInsuranceAmount +
        taxAmount) *
        100
    ) / 100;

    const flag: PayrollItemFlag = "NONE";
    const warnings: string[] = [];

    let netSalary = Math.round((grossSalary - totalDeductions) * 100) / 100;

    // Net must never be negative: cap advance deduction for this month, carry remainder forward.
    let deferredAdvanceAmount = 0;
    if (netSalary < 0 && advancesAmount > 0) {
      const maxAdvanceDeductible = Math.max(0, Math.round((advancesAmount + netSalary) * 100) / 100);
      deferredAdvanceAmount = Math.round((advancesAmount - maxAdvanceDeductible) * 100) / 100;
      advancesAmount = maxAdvanceDeductible;
      totalDeductions = Math.round(
        (absenceAmount + lateDeductionAmount + penaltiesAmount + advancesAmount + loansAmount + employeeInsuranceAmount + taxAmount) * 100
      ) / 100;
      netSalary = Math.round((grossSalary - totalDeductions) * 100) / 100;
      if (deferredAdvanceAmount > 0) {
        warnings.push(`تم ترحيل ${formatNumberAr(deferredAdvanceAmount)} ج.م من السلف للشهر التالي حتى لا يصبح صافي الراتب سالباً`);
      }
    }
    if (advancesAmount > 0) {
      itemComponents.push({ label: "استقطاع سلفة (Advance)", type: "DEDUCTION", amount: advancesAmount });
    }
    if (netSalary < 0) {
      netSalary = 0;
      totalDeductions = grossSalary;
    }
    if (empAttendance.length === 0) {
      warnings.push("لا توجد سجلات حضور مسجلة لهذا الشهر");
    }

    return {
      employeeId: emp.id,
      basicSalary,
      allowancesAmount,
      bonusesAmount,
      overtimeAmount,
      absenceAmount,
      lateAmount: lateDeductionAmount,
      penaltiesAmount,
      advancesAmount,
      deferredAdvanceAmount,
      scheduledAdvancesAmount: deferredAdvanceAmount,
      loansAmount,
      employeeInsuranceAmount,
      companyInsuranceAmount,
      taxAmount,
      totalEarnings,
      totalDeductions,
      grossSalary,
      netSalary,
      workedDays,
      absentDays,
      lateDays,
      overtimeHours,
      flag,
      notes: warnings.length > 0 ? warnings.join("; ") : null,
      components: itemComponents,
    };
  });

  // 11. Aggregate totals
  // A run with no employees is not a payroll run; it is a mistake that would
  // otherwise be approved and filed. Refuse it while there is still someone to
  // tell.
  if (calculatedItems.length === 0) {
    if (scope?.type === "EMP") {
      const targetEmp = await prisma.employee.findUnique({
        where: { id: scope.id },
        select: { fullNameAr: true, fullName: true, status: true, hireDate: true },
      });
      const label = targetEmp ? (targetEmp.fullNameAr || targetEmp.fullName) : "الموظف المختار";
      if (!targetEmp) {
        throw new Error("الموظف المختار غير موجود — لم يتم إنشاء كشف");
      }
      if (targetEmp.status !== "ACTIVE") {
        throw new Error(`الموظف (${label}) حالته غير نشط (${targetEmp.status}) — لم يتم إنشاء كشف`);
      }
      if (targetEmp.hireDate && new Date(targetEmp.hireDate) > periodEnd) {
        const hireStr = new Date(targetEmp.hireDate).toLocaleDateString("ar-EG-u-nu-latn");
        throw new Error(`الموظف (${label}) متعيّن في ${hireStr} بعد فترة هذا الشهر — لم يتم إنشاء كشف`);
      }
      throw new Error(`الموظف (${label}) غير مستحق لكشف هذا الشهر (قد يكون مصروفاً أو بدون بنود مستحقة) — لم يتم إنشاء كشف`);
    }
    throw new Error(
      scope
        ? "النطاق المختار لا يحتوي على موظفين مستحقين لهذا الشهر — لم يتم إنشاء كشف"
        : "لا يوجد موظفون نشطون مستحقون لهذا الشهر — لم يتم إنشاء كشف",
    );
  }

  const totalGross = Math.round(calculatedItems.reduce((sum, i) => sum + i.grossSalary, 0) * 100) / 100;
  const totalDeductions = Math.round(calculatedItems.reduce((sum, i) => sum + i.totalDeductions, 0) * 100) / 100;
  const totalNet = Math.round(calculatedItems.reduce((sum, i) => sum + i.netSalary, 0) * 100) / 100;
  const totalBasic = Math.round(calculatedItems.reduce((sum, i) => sum + i.basicSalary, 0) * 100) / 100;
  const totalAllowances = Math.round(calculatedItems.reduce((sum, i) => sum + i.allowancesAmount, 0) * 100) / 100;
  const totalBonuses = Math.round(calculatedItems.reduce((sum, i) => sum + i.bonusesAmount, 0) * 100) / 100;
  const totalOvertime = Math.round(calculatedItems.reduce((sum, i) => sum + i.overtimeAmount, 0) * 100) / 100;
  const totalAbsenceDeductions = Math.round(calculatedItems.reduce((sum, i) => sum + i.absenceAmount, 0) * 100) / 100;
  const totalLateDeductions = Math.round(calculatedItems.reduce((sum, i) => sum + i.lateAmount, 0) * 100) / 100;
  const totalPenalties = Math.round(calculatedItems.reduce((sum, i) => sum + i.penaltiesAmount, 0) * 100) / 100;
  const totalAdvances = Math.round(calculatedItems.reduce((sum, i) => sum + i.advancesAmount, 0) * 100) / 100;
  const totalLoanInstallments = Math.round(calculatedItems.reduce((sum, i) => sum + i.loansAmount, 0) * 100) / 100;
  const totalEmployeeInsurance = Math.round(calculatedItems.reduce((sum, i) => sum + i.employeeInsuranceAmount, 0) * 100) / 100;
  const totalCompanyInsurance = Math.round(calculatedItems.reduce((sum, i) => sum + i.companyInsuranceAmount, 0) * 100) / 100;
  const totalTax = Math.round(calculatedItems.reduce((sum, i) => sum + i.taxAmount, 0) * 100) / 100;

  // 12. Transactional save: delete old items if existingRun, then create/update PayrollRun
  return auditTransaction(
    async (tx) => {
      let runId: string;

    if (existingRun) {
      runId = existingRun.id;
      // Delete old components and items for clean recalculation (Idempotency)
      await tx.payrollItemComponent.deleteMany({
        where: { PayrollItem: { payrollRunId: runId } },
      });
      await tx.payrollItem.deleteMany({
        where: { payrollRunId: runId },
      });

      await tx.payrollRun.update({
        where: { id: runId },
        data: {
          // Calculated, not approved: approval is a separate decision and a
          // separate button. Saving straight to APPROVED put an unreviewed
          // payroll in the books.
          status: "DRAFT",
          approvedAt: null,
          approvedBy: null,
          // A run that was cancelled keeps the link to the entry it once
          // posted. Recalculating it left that stale link behind, so the next
          // approve/lock believed the accrual was already in the books and
          // locked a sheet with no expense behind it. The link is cleared here,
          // before anything can be posted again.
          journalEntryId: null,
          disbursementJournalEntryId: null,
          totalGross,
          totalDeductions,
          totalNet,
          totalBasic,
          totalAllowances,
          totalBonuses,
          totalOvertime,
          totalAbsenceDeductions,
          totalLateDeductions,
          totalPenalties,
          totalAdvances,
          totalLoanInstallments,
          totalEmployeeInsurance,
          totalCompanyInsurance,
          totalTax,
          employeeCount: calculatedItems.length,
          calculatedAt: new Date(),
          calculatedBy: actorId || null,
        },
      });

      // Calculating only computes. The accrual is posted when the sheet is
      // approved (approvePayrollRun), because a draft is not a liability yet.
    } else {
      const createdRun = await tx.payrollRun.create({
        data: {
          periodId: period.id,
          companyId,
          scopeKey,
          status: "DRAFT",
          totalGross,
          totalDeductions,
          totalNet,
          totalBasic,
          totalAllowances,
          totalBonuses,
          totalOvertime,
          totalAbsenceDeductions,
          totalLateDeductions,
          totalPenalties,
          totalAdvances,
          totalLoanInstallments,
          totalEmployeeInsurance,
          totalCompanyInsurance,
          totalTax,
          employeeCount: calculatedItems.length,
          calculatedAt: new Date(),
          calculatedBy: actorId || null,
        },
      });
      runId = createdRun.id;
      // The run is a money document: it is logged inside the same transaction,
      // so a rolled-back calculate leaves no row and a committed one always has.
      claimAudit("PayrollRun");
      await recordAudit(tx as never, {
        entity: "PayrollRun",
        entityId: createdRun.id,
        action: "CREATE",
        after: {
          id: createdRun.id,
          companyId,
          status: "DRAFT",
          totalGross,
          totalDeductions,
          totalNet,
          totalEmployeeInsurance,
          totalCompanyInsurance,
          totalTax,
          employeeCount: calculatedItems.length,
        },
      });
      // Calculating only computes; the accrual posts on approval.
    }

    // Insert items
    for (const item of calculatedItems) {
      const createdItem = await tx.payrollItem.create({
        data: {
          payrollRunId: runId,
          employeeId: item.employeeId,
          basicSalary: item.basicSalary,
          allowancesAmount: item.allowancesAmount,
          bonusesAmount: item.bonusesAmount,
          overtimeAmount: item.overtimeAmount,
          absenceAmount: item.absenceAmount,
          lateAmount: item.lateAmount,
          penaltiesAmount: item.penaltiesAmount,
          advancesAmount: item.advancesAmount,
          loansAmount: item.loansAmount,
          employeeInsuranceAmount: item.employeeInsuranceAmount,
          companyInsuranceAmount: item.companyInsuranceAmount,
          taxAmount: item.taxAmount,
          totalEarnings: item.totalEarnings,
          totalDeductions: item.totalDeductions,
          grossSalary: item.grossSalary,
          netSalary: item.netSalary,
          workedDays: item.workedDays,
          absentDays: item.absentDays,
          lateDays: item.lateDays,
          overtimeHours: item.overtimeHours,
          flag: item.flag,
          notes: item.notes,
        },
      });

      if (item.components && item.components.length > 0) {
        await tx.payrollItemComponent.createMany({
          data: item.components.map((c) => ({
            payrollItemId: createdItem.id,
            salaryComponentId: c.salaryComponentId || null,
            label: c.label,
            type: c.type,
            amount: c.amount,
          })),
        });
      }
    }

    return tx.payrollRun.findUnique({
      where: { id: runId },
      include: {
        Period: true,
        Items: {
          include: {
            Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } },
            Components: true,
          },
        },
      },
    });
  },
  { timeout: 45000, maxWait: 15000 }
);
}


/**
 * Make sure the company has the accounts a payroll run posts to.
 *
 * Only creates what is missing and only fills empty HR settings, so a company
 * that chose its own accounts keeps them. Returns the labels it created, so the
 * screen can say what happened.
 */
export async function ensurePayrollAccounts(companyId: string): Promise<string[]> {
  const before = await prisma.account.count({
    where: { companyId, code: { in: ["5101", "2002", "1201", "2005"] } },
  });
  if (before >= 4) return [];
  const result = await ensureStandardAccounts(companyId);
  return result.created.map((account) => `${account.code} ${account.name}`);
}

export async function approvePayrollRun(runId: string, actorId?: string) {
  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: { Period: true },
  });

  if (!run) throw new Error("كشف الرواتب غير موجود");
  if (run.status !== "CALCULATED" && run.status !== "DRAFT") {
    throw new Error("الكشف ليس في حالة انتظار الاعتماد");
  }

  // Payroll cannot post without its accounts, and the run is the moment the
  // accountant finds out. The standard chart creates the missing ones (salary
  // expense, salaries payable, advances, penalties) and links them to the HR
  // settings, so payroll is ready to run from the first month of the new year
  // instead of stopping on a chart the company never finished. Anything already
  // there is left exactly as it is.
  await ensurePayrollAccounts(run.companyId);

  // The mapping is checked before the entry, not after it. Approving posts the
  // accrual, and locking validates the same accounts: with a missing treasury or
  // bank account the sheet ended up posted but unlocked — an entry in the books
  // and a run stuck on «معتمد». Nothing is posted unless the accounts are whole.
  // Approving posts the accrual, and an accrual never touches a cash box: the
  // treasury is checked when the money is locked and paid, not here. Requiring it
  // here refused every approval for a company whose treasury was not linked yet,
  // so its payroll never reached the books at all (D50).
  const mapping = await validatePayrollAccountMapping(run.companyId, { requireTreasury: false });
  if (!mapping.isValid) {
    throw new Error(
      `مش هنعتمد الكشف لأن حسابات الرواتب مش مكتملة، ومفيش أي قيد هيتعمل قبل ما تتظبط:\n- ${mapping.missingAccounts.join("\n- ")}`,
    );
  }

  // Approving is the moment the sheet becomes a liability, so this is where the
  // accrual is posted. Calculating only computes: a draft sheet used to post an
  // entry the moment it was calculated, so the ledger claimed payables for a
  // payroll nobody had approved yet.
  return prisma.$transaction(async (tx) => {
    await postPayrollRunJournal(tx, {
      id: run.id,
      companyId: run.companyId,
      date: run.calculatedAt ?? new Date(),
      totalGross: run.totalGross,
      totalAdvances: run.totalAdvances,
      totalLoanInstallments: run.totalLoanInstallments,
      totalWithheld:
        Number(run.totalPenalties || 0) + Number(run.totalAbsenceDeductions || 0) + Number(run.totalLateDeductions || 0),
      // The two insurance shares are part of the accrual: the employee's share
      // reduces what he is owed, the company's share is a cost, and both are a
      // debt to the insurance authority. Leaving them out here made approve's
      // entry differ from the one the lock posts, so locking reversed and
      // re-posted the same accrual with the insurance lines added.
      totalEmployeeInsurance: Number(run.totalEmployeeInsurance || 0),
      totalCompanyInsurance: Number(run.totalCompanyInsurance || 0),
      insuranceAccountId: mapping.accountIds.socialInsurance ?? null,
      label: payrollRunJournalLabel(run.Period?.month ?? 0, run.Period?.year ?? 0, run.scopeKey ?? "MONTHLY"),
    });

    return tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: "APPROVED",
        approvedBy: actorId || null,
        approvedAt: new Date(),
      },
      include: { Period: true },
    });
  });
}

/**
 * A sheet may only be locked or paid when the accrual it claims is actually in
 * the ledger. A cancelled run that was recalculated used to keep a link to an
 * entry that had already been reversed, so the sheet locked with no expense
 * behind it — the income statement showed a payroll cost the journal did not.
 */

export async function lockPayrollRun(runId: string, actorId?: string) {
  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: {
      Period: true,
      Items: true,
    },
  });

  if (!run) throw new Error("كشف الرواتب غير موجود");
  if (!canLockPayrollRun(run.status)) {
    throw new Error("لا يمكن قفل الكشف قبل اعتماده: اعتمد الكشف المحسوب أولاً ثم اقفله");
  }


  // 1. Strict Accounting Mapping Validation (Zero hardcoding)
  const validation = await validatePayrollAccountMapping(run.companyId);
  if (!validation.isValid) {
    throw new Error(
      `فشل قفل كشف الرواتب! يجب أولاً تحديد الحسابات المحاسبية المرتبطة في شاشة الإعدادات:\n- ${validation.missingAccounts.join("\n- ")}`
    );
  }

  const { accountIds } = validation;

  return auditTransaction(
    async (tx) => {
      // 2. Mark PayrollRun as LOCKED
    const lockedRun = await tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: "LOCKED",
        approvedBy: run.approvedBy || actorId || null,
        approvedAt: run.approvedAt || new Date(),
        lockedBy: actorId || null,
        lockedAt: new Date(),
      },
    });

    for (const item of run.Items) {
      // 3. Apply advance schedule deductions for this month (oldest first, net never negative).
      const monthSchedules = await tx.employeeAdvanceSchedule.findMany({
        where: {
          employeeId: item.employeeId,
          companyId: run.companyId,
          status: "PENDING",
          month: run.Period.month,
          year: run.Period.year,
          Advance: { status: { in: ["APPROVED", "DEDUCTING"] } },
        },
        include: { Advance: { select: { id: true, createdAt: true, status: true } } },
        orderBy: [{ Advance: { createdAt: "asc" } }, { createdAt: "asc" }],
      });
      // Legacy advances without schedules
      const legacyAdvs = await tx.employeeAdvance.findMany({
        where: { employeeId: item.employeeId, companyId: run.companyId, status: "APPROVED", deductMonth: run.Period.month, deductYear: run.Period.year, Schedules: { none: {} } },
        select: { id: true, createdAt: true, amount: true },
      });
      for (const la of legacyAdvs) {
        const created = await (tx as unknown as { employeeAdvanceSchedule: { create: (args: unknown) => Promise<unknown> } }).employeeAdvanceSchedule.create({
          data: { advanceId: la.id, companyId: run.companyId, employeeId: item.employeeId, month: run.Period.month, year: run.Period.year, amount: la.amount, status: "PENDING" },
        });
        monthSchedules.push({ ...(created as Record<string, unknown>), Advance: { id: la.id, createdAt: la.createdAt, status: "APPROVED" } } as (typeof monthSchedules)[number]);
      }
      let remainingAdvanceToDeduct = Math.max(0, Math.round(Number(item.advancesAmount || 0) * 100) / 100);
      for (const sch of monthSchedules) {
        const schAmount = Math.round(Number(sch.amount || 0) * 100) / 100;
        if (remainingAdvanceToDeduct <= 0.005) {
          const next = sch.month === 12 ? { month: 1, year: sch.year + 1 } : { month: sch.month + 1, year: sch.year };
          await tx.employeeAdvanceSchedule.update({
            where: { id: sch.id },
            data: { month: next.month, year: next.year },
          });
          continue;
        }
        if (schAmount <= remainingAdvanceToDeduct + 0.005) {
          await tx.employeeAdvanceSchedule.update({
            where: { id: sch.id },
            data: { status: "DEDUCTED", payrollItemId: item.id },
          });
          remainingAdvanceToDeduct = Math.round((remainingAdvanceToDeduct - schAmount) * 100) / 100;
        } else {
          const deductedPart = Math.round(remainingAdvanceToDeduct * 100) / 100;
          const deferredPart = Math.round((schAmount - deductedPart) * 100) / 100;
          await tx.employeeAdvanceSchedule.update({
            where: { id: sch.id },
            data: { amount: deductedPart, status: "DEDUCTED", payrollItemId: item.id },
          });
          if (deferredPart > 0.005) {
            const next = sch.month === 12 ? { month: 1, year: sch.year + 1 } : { month: sch.month + 1, year: sch.year };
            await tx.employeeAdvanceSchedule.create({
              data: {
                advanceId: sch.advanceId,
                companyId: sch.companyId,
                employeeId: sch.employeeId,
                month: next.month,
                year: next.year,
                amount: deferredPart,
                status: "PENDING",
              },
            });
          }
          remainingAdvanceToDeduct = 0;
        }
      }

      const touchedAdvanceIds = Array.from(new Set(monthSchedules.map((s) => s.advanceId)));
      for (const advanceId of touchedAdvanceIds) {
        const pendingCount = await tx.employeeAdvanceSchedule.count({
          where: { advanceId, status: "PENDING" },
        });
        if (pendingCount === 0) {
          await tx.employeeAdvance.update({
            where: { id: advanceId },
            data: { status: "COMPLETED", payrollItemId: item.id },
          });
        } else {
          await tx.employeeAdvance.update({
            where: { id: advanceId },
            data: { status: "DEDUCTING", payrollItemId: item.id },
          });
        }
      }

      // 4. Mark due Loan Installments as PAID and set payrollItemId
      const dueInstallments = await tx.loanInstallment.findMany({
        where: {
          status: "PENDING_PAY",
          dueDate: { lte: run.Period.endDate },
          Loan: { employeeId: item.employeeId, companyId: run.companyId, status: { in: ["APPROVED", "DEDUCTING"] } },
        },
      });

      for (const inst of dueInstallments) {
        await tx.loanInstallment.update({
          where: { id: inst.id },
          data: {
            status: "PAID",
            paidDate: new Date(),
            paidMonth: run.Period.month,
            paidYear: run.Period.year,
            payrollItemId: item.id,
          },
        });

        // Check if all installments of this loan are paid
        const remainingInsts = await tx.loanInstallment.count({
          where: { loanId: inst.loanId, status: "PENDING_PAY" },
        });
        if (remainingInsts === 0) {
          await tx.employeeLoan.update({
            where: { id: inst.loanId },
            data: { status: "COMPLETED" },
          });
        }
      }

      // 5. Mark Bonuses as COMPLETED and set payrollItemId
      await tx.employeeBonus.updateMany({
        where: {
          employeeId: item.employeeId,
          companyId: run.companyId,
          status: "APPROVED",
          targetMonth: run.Period.month,
          targetYear: run.Period.year,
        },
        data: {
          status: "COMPLETED",
          payrollItemId: item.id,
        },
      });

      // 6. Mark Penalties as COMPLETED and set payrollItemId
      await tx.employeePenalty.updateMany({
        where: {
          employeeId: item.employeeId,
          companyId: run.companyId,
          status: "APPROVED",
          targetMonth: run.Period.month,
          targetYear: run.Period.year,
        },
        data: {
          status: "COMPLETED",
          payrollItemId: item.id,
        },
      });
    }


    // 7. Create Balanced Journal Entry (القيد المحاسبي المتوازن آلياً)
    const entryNumber = `JV-PAY-${run.Period.year}-${String(run.Period.month).padStart(2, "0")}-${run.id.slice(-4).toUpperCase()}`;
    const description = `استحقاق رواتب وأجور شهر ${run.Period.month}/${run.Period.year}`;

    // Build journal items with strict mathematical balance:
    // Debits:
    //   - Payroll Expense: totalGross
    //   - Company Insurance Expense: totalCompanyInsurance
    // Credits:
    //   - Salaries Payable (Net): totalNet
    //   - Employee Advances: totalAdvances
    //   - Employee Loans: totalLoanInstallments
    //   - Social Insurance Authority: totalEmployeeInsurance + totalCompanyInsurance
    //   - Tax Authority: totalTax
    //   - Penalties / Lateness / Absence (credited to payroll expense or company clearing to balance gross):
    //     residual = totalPenalties + totalAbsenceDeductions + totalLateDeductions

    const journalItems: Array<{ accountId: string; debit: number; credit: number }> = [];

    // DEBITS:
    journalItems.push({
      accountId: accountIds.payrollExpense!,
      debit: run.totalGross,
      credit: 0,
    });

    if (run.totalCompanyInsurance > 0 && accountIds.socialInsurance) {
      journalItems.push({
        accountId: accountIds.payrollExpense!, // Insurance is part of overall personnel expense
        debit: run.totalCompanyInsurance,
        credit: 0,
      });
    }

    // CREDITS:
    if (run.totalNet > 0 && accountIds.salariesPayable) {
      journalItems.push({
        accountId: accountIds.salariesPayable,
        debit: 0,
        credit: run.totalNet,
      });
    }

    if (run.totalAdvances > 0 && accountIds.advances) {
      journalItems.push({
        accountId: accountIds.advances,
        debit: 0,
        credit: run.totalAdvances,
      });
    }

    if (run.totalLoanInstallments > 0 && accountIds.loans) {
      journalItems.push({
        accountId: accountIds.loans,
        debit: 0,
        credit: run.totalLoanInstallments,
      });
    }

    const totalInsurancePayable = run.totalEmployeeInsurance + run.totalCompanyInsurance;
    if (totalInsurancePayable > 0 && accountIds.socialInsurance) {
      journalItems.push({
        accountId: accountIds.socialInsurance,
        debit: 0,
        credit: totalInsurancePayable,
      });
    }

    if (run.totalTax > 0 && accountIds.taxAuthority) {
      journalItems.push({
        accountId: accountIds.taxAuthority,
        debit: 0,
        credit: run.totalTax,
      });
    }

    // Penalties, absences, and late deductions reduce company payroll expense or credit clearing
    const penaltyAndDeductionsCredit = Math.round(
      (run.totalPenalties + run.totalAbsenceDeductions + run.totalLateDeductions) * 100
    ) / 100;

    if (penaltyAndDeductionsCredit > 0) {
      journalItems.push({
        accountId: accountIds.payrollExpense!, // credit back expense or penalties account
        debit: 0,
        credit: penaltyAndDeductionsCredit,
      });
    }

    // Verify balance
    const totalDebit = Math.round(journalItems.reduce((sum, j) => sum + j.debit, 0) * 100) / 100;
    const totalCredit = Math.round(journalItems.reduce((sum, j) => sum + j.credit, 0) * 100) / 100;

    if (Math.abs(totalDebit - totalCredit) > 0.01) {
      throw new Error(`القيد المحاسبي غير متوازن! إجمالي المدين (${totalDebit}) لا يتطابق مع إجمالي الدائن (${totalCredit})`);
    }

    // Approval already posted this run's accrual under the shared payroll
    // reference. Locking used to post a full entry of its own on top of it, so
    // one sheet cost the company twice: double salary expense and double
    // payables. Clear whatever is already there first, so a run keeps exactly
    // one accrual entry whichever step posted it.
    const existingAccrual = await tx.journalEntry.findMany({
      where: { referenceId: run.id, referenceType: { in: [PAYROLL_JE_REF, "PayrollRun"] } },
      select: { id: true, items: { select: { accountId: true, debit: true, credit: true } } },
    });
    const round2 = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;
    // The same sheet posted again with the same figures keeps the entry it has.
    // Approving already posts the accrual, and locking then reversed it and
    // posted an identical one, so one payroll run left three entries in the
    // journal — the accrual, its reversal, and the same accrual again.
    const keepExisting =
      existingAccrual.length === 1 &&
      existingAccrual[0].items.length === journalItems.length &&
      journalItems.every((line) =>
        existingAccrual[0].items.some(
          (item) =>
            item.accountId === line.accountId &&
            round2(item.debit) === round2(line.debit) &&
            round2(item.credit) === round2(line.credit),
        ),
      );
    if (existingAccrual.length > 0 && !keepExisting) {
      await auditEntryDeletion(tx, { referenceId: run.id, referenceType: { in: [PAYROLL_JE_REF, "PayrollRun"] } }, "حذف قيد كشف رواتب سابق قبل إعادة ترحيله عند القفل");
      // The accrual entries are closed out with reversals, never deleted: the
      // ledger keeps what was accrued and what cancelled it.
      for (const entry of existingAccrual) {
        await reverseJournalEntryById(tx as never, entry.id, {
          reason: "إعادة حساب استحقاق الرواتب",
          reversalReferenceType: "PAYROLL_ACCRUAL_REVERSAL",
        });
      }
    }

    const journalEntry = keepExisting
      ? existingAccrual[0]
      : await tx.journalEntry.create({
      data: {
        companyId: run.companyId,
        entryNumber,
        date: new Date(),
        description,
        referenceType: PAYROLL_JE_REF,
        referenceId: run.id,
        isVerified: true,
        items: {
          create: journalItems.map((j) => ({
            accountId: j.accountId,
            debit: j.debit,
            credit: j.credit,
          })),
        },
      },
    });

    // Link JournalEntry to PayrollRun
    await tx.payrollRun.update({
      where: { id: run.id },
      data: { journalEntryId: journalEntry.id },
    });

    // Log approval
    await tx.approvalLog.create({
      data: {
        userId: actorId || "system",
        action: "LOCK",
        entityType: "PayrollRun",
        entityId: run.id,
        notes: `قفل كشف رواتب شهر ${run.Period.month}/${run.Period.year} مع إنشاء القيد المحاسبي ${entryNumber}`,
      },
    });

    return {
      run: lockedRun,
      journalEntry,
    };
  },
  { timeout: 45000, maxWait: 15000 }
);
}

export interface DisbursePayrollOptions {
  runId: string;
  actorId?: string;
  /** Overrides the treasury account configured in the company HR settings. */
  treasuryAccountId?: string;
  /**
   * The cash box the money leaves. Without it the payout used the company's
   * default treasury, so salaries could only ever be paid from the real cash
   * box — there was no way to pay from a chosen one.
   */
  treasuryId?: string;
  disbursementMethod?: string;
}

/**
 * Pays the employees of a locked run (صرف الرواتب).
 *
 * Locking posts the ACCRUAL — the salary is owed to the employees but the
 * money has not moved. Paying them is a second entry: Salaries Payable is
 * debited and the treasury is credited, which is the moment the company's
 * cash actually leaves. Without this step the company report can never show
 * a single pound of salary leaving the bank.
 *
 * Only the NET amount is paid out here. The other credits created at lock
 * time (employee insurance, tax, advance and loan recovery) are owed to
 * third parties and stay open as liabilities until they are remitted.
 */
/**
 * Cancels a payroll run: every effect the run put on the books is reversed and
 * the run goes back to DRAFT so the month can be recalculated.
 *
 * Reversing means, in one transaction:
 * - delete the accrual journal entry and the disbursement journal entry it posted;
 * - give back the advance schedules it marked DEDUCTED (and fold back the split
 *   remainder it pushed into the next month);
 * - return advances and loan installments it consumed to their open state;
 * - unlink the bonuses and penalties it pulled into payslips.
 *
 * The run itself is kept, as a draft, with an approval-log row carrying the
 * reason — a payroll run is never erased.
 */
export async function cancelPayrollRun(
  runId: string,
  actorId: string,
  reason: string,
  options: { reversePayout?: boolean } = {},
) {
  const trimmedReason = (reason || "").trim();
  if (trimmedReason.length < 3) {
    throw new PayrollRefusal("سبب إلغاء كشف الرواتب مطلوب", "CANCEL_REASON_REQUIRED", 400);
  }

  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: { Period: true, Items: { select: { id: true, employeeId: true } } },
  });
  if (!run) throw new PayrollRefusal("كشف الرواتب غير موجود", "PAYROLL_NOT_FOUND", 404);
  // A paid run cannot be cancelled: cancelling deletes the disbursement entry,
  // which puts the cash back in the books, but the money already left the
  // treasury — so the two drift apart with no voucher to explain it. The
  // payment is undone first, then the run is cancelled.
  // The question is not "was a payout entry posted?" but "did money actually
  // leave the box for this sheet?". A payout that was reversed with a voucher
  // put the cash back, so the sheet is unpaid again and can be cancelled.
  //
  // Net = the run's own payout vouchers minus the reversal vouchers posted
  // against them. Payroll used to post its payout voucher with no link to the
  // run, so a run disbursed before that link existed cannot be measured: it
  // keeps the old refusal instead of guessing zero.
  const payoutVouchers = await prisma.treasuryTransaction.findMany({
    where: { payrollRunId: run.id, direction: "OUT", status: "POSTED", isDeleted: false },
    select: { id: true, amount: true },
  });
  const payoutReversals = payoutVouchers.length
    ? await prisma.treasuryTransaction.findMany({
        where: { reversedTransactionId: { in: payoutVouchers.map((voucher) => voucher.id) }, status: "POSTED", isDeleted: false },
        select: { amount: true },
      })
    : [];
  const paidOut = payoutVouchers.reduce((sum, voucher) => sum + Number(voucher.amount ?? 0), 0);
  const returned = payoutReversals.reduce((sum, voucher) => sum + Number(voucher.amount ?? 0), 0);
  const netOut = Math.round((paidOut - returned) * 100) / 100;

  // No live payout voucher means no cash is out for this sheet, whatever the
  // run's own flags say. A voucher that was deleted (or one posted before the
  // link existed and since removed) left `disbursedAt` and `totalPaid` behind, and
  // the refusal here made the sheet impossible to cancel, impossible to delete
  // and impossible to pay again — stuck for good. The flags are cleared by the
  // cancellation below, and any payout entry it posted is reversed with it.
  if (payoutVouchers.length === 0 && (run.disbursedAt || run.disbursementJournalEntryId || Number(run.totalPaid ?? 0) > 0)) {
    await recordAudit(prisma as never, {
      entity: "PayrollRun",
      entityId: run.id,
      action: "UPDATE",
      companyId: run.companyId,
      before: {
        status: run.status,
        disbursedAt: run.disbursedAt,
        totalPaid: run.totalPaid,
        note: "إلغاء كشف كان معلّم «مصروف» وسند صرفه مش موجود — الأعلام هتتصفّر مع الإلغاء",
      },
    });
  }
  // The accountant can ask for the payout to be undone as part of the cancel:
  // the voucher is reversed with the reason, the cash goes back into the box,
  // and only then is the sheet cancelled. Without that request the refusal
  // stands — cancelling must never quietly put cash back on its own.
  if (netOut > 0 && !options.reversePayout) {
    const partial = returned > 0;
    throw new PayrollRefusal(
      partial
        ? `خرج من الخزينة على الكشف ده ${netOut} ج.م لسه ما رجعوش (اتصرف ${paidOut} ورجع ${returned} بسند عكسي). كمّل العكس لباقي المبلغ، وبعدها الغِ الكشف.`
        : `الكشف ده اتصرف فعلًا وخرج من الخزينة ${netOut} ج.م. اعمل سند عكسي لصرف الرواتب الأول، وبعدها الغِ الكشف — إلغاؤه دلوقتي بيمسح قيد الصرف من غير ما يرجّع النقد، فالدفاتر هتختلف عن الخزينة.`,
      "PAYROLL_ALREADY_PAID",
      409,
    );
  }

  const nextMonth = run.Period.month === 12 ? 1 : run.Period.month + 1;
  const nextYear = run.Period.month === 12 ? run.Period.year + 1 : run.Period.year;

  return auditTransaction(async (tx) => {
    // 0. The payout the sheet already made. Each live payout voucher is reversed
    // with the cancel reason before anything else moves, so the cash is back in
    // the box and the ledger carries one voucher explaining why. Only reached
    // when the caller asked for it; the guard above refuses otherwise.
    if (netOut > 0) {
      for (const voucher of payoutVouchers) {
        const alreadyReversed = await tx.treasuryTransaction.findFirst({
          where: { reversedTransactionId: voucher.id, isDeleted: false },
          select: { id: true },
        });
        if (alreadyReversed) continue;
        await reverseTreasuryTransaction(
          tx,
          voucher.id,
          actorId,
          `عكس صرف كشف رواتب ملغي — ${trimmedReason}`,
        );
      }
    }

    // 1. The two journal entries this run posted. Cancelling reverses them with
    // a reasoned entry instead of deleting: the ledger keeps the accrual and the
    // payout it once claimed, next to the entry that cancelled them.
    await closeOutJournalEntries(tx, {
      // The reversal entry has to be inside the net. Closing out only the
      // original type meant a second cancel — or a delete after a cancel — read
      // the original again and reversed it a second time, which turned the
      // salary expense into a credit balance.
      referenceTypes: [PAYROLL_JE_REF, "PayrollDisbursement", "PAYROLL_RUN_REVERSAL"],
      referenceId: run.id,
      companyId: run.companyId,
      reason: `عكس قيد كشف رواتب ملغي — ${reason}`,
      reversalReferenceType: "PAYROLL_RUN_REVERSAL",
    });

    const itemIds = run.Items.map((item) => item.id);

    // 2. Advance schedules taken by this run.
    if (itemIds.length > 0) {
      const deducted = await tx.employeeAdvanceSchedule.findMany({
        where: { payrollItemId: { in: itemIds }, status: "DEDUCTED" },
        select: { id: true, advanceId: true, amount: true, month: true, year: true },
      });

      if (deducted.length > 0) {
        // When a schedule was split, the remainder was parked as a PENDING row for
        // the following month. Read every parked row in one query, then fold each
        // one back; the rest of the schedules go back in a single statement.
        const advanceIds = Array.from(new Set(deducted.map((schedule) => schedule.advanceId)));
        const deferredRows = await tx.employeeAdvanceSchedule.findMany({
          where: {
            advanceId: { in: advanceIds },
            status: "PENDING",
            month: nextMonth,
            year: nextYear,
          },
          select: { id: true, advanceId: true, amount: true },
        });
        const deferredByAdvance = new Map<string, { id: string; amount: number }>();
        for (const row of deferredRows) {
          if (!deferredByAdvance.has(row.advanceId)) {
            deferredByAdvance.set(row.advanceId, { id: row.id, amount: Number(row.amount) });
          }
        }

        const foldedIds = new Set<string>();
        for (const schedule of deducted) {
          const deferred = deferredByAdvance.get(schedule.advanceId);
          if (!deferred) continue;
          await tx.employeeAdvanceSchedule.update({
            where: { id: schedule.id },
            data: {
              amount: Math.round((Number(schedule.amount) + deferred.amount) * 100) / 100,
              status: "PENDING",
              payrollItemId: null,
            },
          });
          await tx.employeeAdvanceSchedule.delete({ where: { id: deferred.id } }).catch(() => undefined);
          foldedIds.add(schedule.id);
        }

        const untouched = deducted.map((schedule) => schedule.id).filter((id) => !foldedIds.has(id));
        if (untouched.length > 0) {
          await tx.employeeAdvanceSchedule.updateMany({
            where: { id: { in: untouched } },
            data: { status: "PENDING", payrollItemId: null },
          });
        }
      }

      // 3. Advances this run closed or started deducting go back to approved.
      await tx.employeeAdvance.updateMany({
        where: { payrollItemId: { in: itemIds } },
        data: { status: "APPROVED", payrollItemId: null },
      });

      // 4. Loan installments this run marked paid.
      const paidInstallments = await tx.loanInstallment.findMany({
        where: { payrollItemId: { in: itemIds }, status: "PAID" },
        select: { loanId: true },
      });
      await tx.loanInstallment.updateMany({
        where: { payrollItemId: { in: itemIds }, status: "PAID" },
        data: { status: "PENDING_PAY", paidDate: null, paidMonth: null, paidYear: null, payrollItemId: null },
      });
      const loanIds = Array.from(new Set(paidInstallments.map((row) => row.loanId)));
      if (loanIds.length > 0) {
        await tx.employeeLoan.updateMany({
          where: { id: { in: loanIds }, status: "COMPLETED" },
          data: { status: "APPROVED" },
        });
      }

      // 5. Bonuses and penalties pulled into payslips.
      await tx.employeeBonus.updateMany({
        where: { payrollItemId: { in: itemIds } },
        data: { payrollItemId: null },
      });
      await tx.employeePenalty.updateMany({
        where: { payrollItemId: { in: itemIds } },
        data: { payrollItemId: null },
      });
    }

    // 6. The run goes back to draft: kept, visible, and ready to recalculate.
    const cancelled = await tx.payrollRun.update({
      where: { id: runId },
      data: {
        status: "DRAFT",
        approvedBy: null,
        approvedAt: null,
        lockedBy: null,
        lockedAt: null,
        journalEntryId: null,
        totalPaid: 0,
        disbursedAt: null,
        disbursedBy: null,
        disbursementMethod: null,
        treasuryAccountId: null,
        disbursementJournalEntryId: null,
      },
    });

    await tx.approvalLog.create({
      data: {
        userId: actorId,
        action: "CANCEL_PAYROLL_RUN",
        entityType: "PayrollRun",
        entityId: runId,
        notes: trimmedReason,
      },
    }).catch(() => undefined);

    return cancelled;
  }, { timeout: 60_000, maxWait: 15_000 });
}

export async function disbursePayrollRun(options: DisbursePayrollOptions) {
  const { runId, actorId } = options;

  const run = await prisma.payrollRun.findUnique({
    where: { id: runId },
    include: { Period: true },
  });

  if (!run) throw new Error("كشف الرواتب غير موجود");
  // A run whose accrual is already in the journal is posted, even if its status
  // column still says APPROVED (approving posts the entry). Refusing it left the
  // sheet locked in fact and unpaid in appearance, so the status is repaired
  // here and the payout goes ahead.
  const posted = run.status === "LOCKED" || Boolean(run.journalEntryId);
  if (!posted) {
    throw new Error("يجب قفل كشف الرواتب واعتماده قبل الصرف");
  }
  if (run.status !== "LOCKED") {
    await prisma.payrollRun.update({
      where: { id: run.id },
      data: { status: "LOCKED", lockedAt: run.lockedAt ?? new Date(), lockedBy: run.lockedBy ?? actorId ?? null },
    });
  }
  if (run.disbursedAt) {
    throw new Error("تم صرف هذا الكشف مسبقاً");
  }


  const amount = Math.round((run.totalNet || 0) * 100) / 100;
  if (amount <= 0) {
    throw new Error("لا يوجد صافي رواتب للصرف في هذا الكشف");
  }

  // Salaries are paid out of the company treasury, so the treasury is resolved
  // first and the ledger follows it: the money leaves a real cash box and lands
  // on that box's own account. A bank account in the HR settings used to be the
  // account credited while the cash box moved — two different places for one
  // payment.
  const payrollTreasury = options.treasuryId
    ? await prisma.treasury.findFirst({
        where: { id: options.treasuryId, companyId: run.companyId, isActive: true },
        select: { id: true, name: true, accountId: true },
      })
    : await requireCompanyTreasury(prisma as never, run.companyId);
  if (!payrollTreasury) {
    throw new Error("مفيش خزينة تابعة لشركة الكشف تصرف منها الرواتب. اضبط خزينة الشركة الأول.");
  }

  const validation = await validatePayrollAccountMapping(run.companyId);
  const { accountIds } = validation;
  if (!accountIds.salariesPayable) {
    throw new Error("حساب مستحقات الرواتب غير محدد في إعدادات الموارد البشرية");
  }

  const treasuryAccountId = payrollTreasury.accountId || options.treasuryAccountId || accountIds.treasury;
  if (!treasuryAccountId) {
    throw new Error("الخزينة اللي هتصرف منها الرواتب مش مربوطة بحساب في دليل الحسابات. اربطها من شاشة الخزائن الأول.");
  }

  // The treasury account has to belong to the same company as the run —
  // otherwise the disbursement would move money in one company's books to
  // pay another company's employees.
  const treasuryAccount = await prisma.account.findFirst({
    where: { id: treasuryAccountId, companyId: run.companyId, isActive: true },
    select: { id: true, name: true },
  });
  if (!treasuryAccount) {
    throw new Error("حساب الخزينة المحدد غير موجود ضمن حسابات الشركة");
  }

  const entryNumber = `JV-PAYOUT-${run.Period.year}-${String(run.Period.month).padStart(2, "0")}-${run.id.slice(-4).toUpperCase()}`;
  const description = `صرف رواتب وأجور شهر ${run.Period.month}/${run.Period.year}`;

  return auditTransaction(
    async (tx) => {
      // Claim the payout inside the transaction, before anything is posted.
      // `disbursedAt` was only read above, outside the transaction: two clicks
      // in the same frame both read null and both paid the whole sheet — two
      // vouchers, two entries, and the box short by a month of salaries while
      // the sheet looked paid once.
      const payoutStamp = new Date();
      const claimed = await tx.payrollRun.updateMany({
        where: { id: runId, disbursedAt: null },
        data: { disbursedAt: payoutStamp, disbursedBy: actorId || null },
      });
      if (claimed.count !== 1) throw new Error("تم صرف هذا الكشف مسبقاً");

      const journalEntry = await tx.journalEntry.create({
        data: {
          companyId: run.companyId,
          entryNumber,
          date: new Date(),
          description,
          referenceType: "PayrollDisbursement",
          referenceId: run.id,
          isVerified: true,
          items: {
            create: [
              {
                accountId: accountIds.salariesPayable!,
                debit: amount,
                credit: 0,
              },
              {
                accountId: treasuryAccount.id,
                debit: 0,
                credit: amount,
              },
            ],
          },
        },
      });

      // The ledger recorded the cash leaving, but the treasury screen never
      // moved: payroll posted only a journal entry, so the cash box and the cash
      // account drifted apart with every salary run and no payment voucher
      // existed for the money. Post the voucher the same way every other cash
      // movement does, so the box, the voucher list and the ledger agree.
      const payoutVoucher = await postTreasuryTransaction(tx, {
        accounting: "skip",
        companyId: run.companyId,
        treasuryId: payrollTreasury.id,
        direction: "OUT",
        voucherType: "PAYMENT",
        amount,
        transactionDate: new Date(),
        description: `صرف رواتب وأجور شهر ${run.Period.month}/${run.Period.year}`,
        // One payout covers the whole sheet, so there is no single employee to
        // name; the accrual it settles is already in the ledger.
        partyType: "OTHER",
        createdBy: actorId || "system",
      });
      // The voucher says which run it pays, so the cancel guard can add up what
      // really left the box for this sheet instead of trusting that a payout
      // entry exists. Set after posting: the voucher writer owns its own shape.
      if (payoutVoucher?.id) {
        await tx.treasuryTransaction.update({
          where: { id: payoutVoucher.id },
          data: { payrollRunId: run.id },
        });
      }

      const paidRun = await tx.payrollRun.update({
        where: { id: runId },
        data: {
          totalPaid: amount,
          disbursedAt: payoutStamp,
          disbursedBy: actorId || null,
          // Salaries leave the treasury, never a bank account.
          disbursementMethod: "CASH",
          treasuryAccountId: treasuryAccount.id,
          disbursementJournalEntryId: journalEntry.id,
        },
        include: { Period: true },
      });

      await tx.approvalLog.create({
        data: {
          userId: actorId || "system",
          action: "DISBURSE",
          entityType: "PayrollRun",
          entityId: run.id,
          notes: `صرف رواتب شهر ${run.Period.month}/${run.Period.year} بمبلغ ${amount} عبر القيد ${entryNumber}`,
        },
      });

      return {
        run: paidRun,
        journalEntry,
      };
    },
    { timeout: 45000, maxWait: 15000 }
  );
}
