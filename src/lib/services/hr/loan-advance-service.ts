/**
 * Employee Loans & Advances Service
 *
 * Handles complete lifecycle of advances and loans:
 * - Salary cap validations from HrSetting (soft warnings with override)
 * - Automatic installment schedule generation (mathematically balanced)
 * - Immediate execution & atomic Treasury integration (no approval workflow)
 * - Direct cash repayment & early payoff with Treasury receipts
 * - Postponement with schedule extension
 * - Safe cancellation with full Treasury reversal
 */
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { getCompanyHrSettings } from "./hr-settings-service";
import { addMonths } from "date-fns";
import { assertOrOverride, withOverrideNote } from "./rule-warning";
import { calculateInstallments } from "@/lib/hr/installments";
import {
  idempotentRecordId,
  postTreasuryTransaction,
  reverseTreasuryTransaction,
} from "@/lib/treasury";
import { formatNumberAr } from "@/lib/format-number";
import { postEmployeeAdvanceJournal, deleteEmployeeAdvanceJournal } from "@/lib/hr-advance-journal";

export { calculateInstallments };

export interface RequestAdvanceInput {
  companyId: string;
  employeeId: string;
  amount: number;
  deductMonth: number;
  deductYear: number;
  reason: string;
  requestDate?: Date;
  actorId?: string;
  treasuryId?: string | null;
  clientRequestId?: string | null;
  /** Continue even if business-rule warnings were raised (recorded in reason). */
  force?: boolean;
}

export interface CreateLoanInput {
  companyId: string;
  employeeId: string;
  totalAmount: number;
  installmentCount: number;
  startDate: Date;
  reason: string;
  actorId?: string;
  treasuryId?: string | null;
  transactionDate?: Date;
  clientRequestId?: string | null;
  force?: boolean;
}

export interface RepaymentTreasuryOptions {
  treasuryId?: string | null;
  clientRequestId?: string | null;
}

// ───────────────────────────────────────────────
// ADVANCES (السلف الآنية)
// ───────────────────────────────────────────────

export interface AdvanceScheduleAllocation { month: number; year: number; amount: number; }
export interface AdvanceSchedulePlan {
  schedules: AdvanceScheduleAllocation[];
  excessAmount: number;
  carryOverMonths: number;
}

function nextMonthYear(month: number, year: number) {
  return month === 12 ? { month: 1, year: year + 1 } : { month: month + 1, year };
}

export async function buildAdvanceSchedulePlan(
  input: {
    companyId: string;
    employeeId: string;
    salary: number;
    amount: number;
    startMonth: number;
    startYear: number;
    excludeAdvanceId?: string;
  },
  dbClient: { employeeAdvanceSchedule?: { aggregate: typeof prisma.employeeAdvanceSchedule.aggregate } } = prisma,
): Promise<AdvanceSchedulePlan> {
  const salary = Math.max(0, Number(input.salary || 0));
  const totalAmount = Math.round(Number(input.amount || 0) * 100) / 100;
  if (!(totalAmount > 0)) return { schedules: [], excessAmount: 0, carryOverMonths: 0 };

  // If no salary cap can be applied, keep in start month.
  if (!(salary > 0)) {
    return {
      schedules: [{ month: input.startMonth, year: input.startYear, amount: totalAmount }],
      excessAmount: 0,
      carryOverMonths: 0,
    };
  }

  const schedules: AdvanceScheduleAllocation[] = [];
  let remaining = totalAmount;
  let month = input.startMonth;
  let year = input.startYear;
  let guard = 0;
  const schedModel = dbClient.employeeAdvanceSchedule ?? prisma.employeeAdvanceSchedule;

  while (remaining > 0.005 && guard < 60) {
    const existing = await schedModel.aggregate({
      where: {
        companyId: input.companyId,
        employeeId: input.employeeId,
        month,
        year,
        status: { in: ["PENDING", "DEDUCTED"] },
        ...(input.excludeAdvanceId ? { advanceId: { not: input.excludeAdvanceId } } : {}),
      },
      _sum: { amount: true },
    });
    const alreadyScheduled = Math.round(Number(existing._sum.amount || 0) * 100) / 100;
    const available = Math.max(0, Math.round((salary - alreadyScheduled) * 100) / 100);
    const alloc = Math.min(remaining, available);
    if (alloc > 0.005) {
      const roundedAlloc = Math.round(alloc * 100) / 100;
      schedules.push({ month, year, amount: roundedAlloc });
      remaining = Math.round((remaining - roundedAlloc) * 100) / 100;
    }
    const next = nextMonthYear(month, year);
    month = next.month;
    year = next.year;
    guard += 1;
  }

  // Safety fallback: if still remaining (should be rare), put in last month.
  if (remaining > 0.005) {
    if (schedules.length === 0) {
      schedules.push({ month: input.startMonth, year: input.startYear, amount: Math.round(remaining * 100) / 100 });
    } else {
      schedules[schedules.length - 1].amount = Math.round((schedules[schedules.length - 1].amount + remaining) * 100) / 100;
    }
    remaining = 0;
  }

  const firstMonthAmount = schedules[0] ? schedules[0].amount : 0;
  const excessAmount = Math.round(Math.max(0, totalAmount - firstMonthAmount) * 100) / 100;
  const carryOverMonths = Math.max(0, schedules.length - 1);

  // Merge same month if any (shouldn't happen) and normalize rounding on last
  const normalized: AdvanceScheduleAllocation[] = [];
  for (const s of schedules) {
    const prev = normalized[normalized.length - 1];
    if (prev && prev.month === s.month && prev.year === s.year) prev.amount = Math.round((prev.amount + s.amount) * 100) / 100;
    else normalized.push({ ...s });
  }
  const sum = Math.round(normalized.reduce((a, b) => a + b.amount, 0) * 100) / 100;
  const diff = Math.round((totalAmount - sum) * 100) / 100;
  if (normalized.length > 0 && Math.abs(diff) >= 0.01) {
    normalized[normalized.length - 1].amount = Math.round((normalized[normalized.length - 1].amount + diff) * 100) / 100;
  }

  return { schedules: normalized, excessAmount, carryOverMonths };
}

export async function requestAdvance(input: RequestAdvanceInput) {
  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 120)
      : null;

  if (clientRequestId) {
    const existingByRequest = await prisma.employeeAdvance.findUnique({
      where: { id: idempotentRecordId("adv", input.companyId, clientRequestId) },
      include: { Employee: true },
    });
    if (existingByRequest) return existingByRequest;
  }

  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("يرجى إدخال مبلغ سلفة صحيح أكبر من صفر");
  }
  if (!Number.isInteger(input.deductMonth) || input.deductMonth < 1 || input.deductMonth > 12 || !Number.isInteger(input.deductYear) || input.deductYear < 2000 || input.deductYear > 2100) {
    throw new Error("شهر أو سنة الخصم غير صحيحة");
  }

  await getCompanyHrSettings(input.companyId);

  return auditTransaction(
    async (tx) => {
      try {
        if (typeof (tx as unknown as { $queryRaw?: unknown }).$queryRaw === "function") {
          await (tx as unknown as { $queryRaw: (strings: TemplateStringsArray, ...vals: unknown[]) => Promise<unknown> }).$queryRaw`SELECT "id" FROM public."Employee" WHERE "id" = ${input.employeeId} FOR UPDATE`;
        }
      } catch {
        // Ignore on mocked/legacy clients without $queryRaw
      }

      const txEmployee = await tx.employee.findUnique({
        where: { id: input.employeeId },
      });
      const employee =
        txEmployee && "status" in txEmployee
          ? txEmployee
          : await prisma.employee.findUnique({
              where: { id: input.employeeId },
            });

      if (!employee) throw new Error("الموظف غير موجود");
      if (employee.companyId !== input.companyId) throw new Error("الموظف لا يتبع هذه الشركة");

      const warnings: string[] = [];
      if (employee.status !== "ACTIVE") warnings.push("الموظف ليس على رأس العمل");

      const salary = Number(employee.baseSalary || 0);
      if (salary <= 0) {
        warnings.push("الراتب الأساسي للموظف غير محدد (صفر)، لم يتم تطبيق الحد الشهري للسلف");
      }

      // Monthly advance limit with carry-over: total scheduled deductions in a month must not exceed salary.
      const schedulePlan = await buildAdvanceSchedulePlan(
        {
          companyId: input.companyId,
          employeeId: input.employeeId,
          salary,
          amount: input.amount,
          startMonth: input.deductMonth,
          startYear: input.deductYear,
        },
        tx as unknown as { employeeAdvanceSchedule?: { aggregate: typeof prisma.employeeAdvanceSchedule.aggregate } },
      );

      if (schedulePlan.excessAmount > 0) {
        warnings.push(
          `لقد تجاوزت الراتب. المبلغ الزائد ${formatNumberAr(schedulePlan.excessAmount)} ج.م سيتم خصمه من راتب الشهر التالي`
        );
      }
      if (schedulePlan.carryOverMonths > 0) {
        warnings.push(
          `سيتم توزيع خصم السلفة على ${schedulePlan.carryOverMonths + 1} أشهر بناءً على حد الراتب الشهري`
        );
      }

      // Existing advance warning kept informational (schedules handle cap).
      const existing =
        (await tx.employeeAdvance.findFirst({
          where: {
            employeeId: input.employeeId,
            deductMonth: input.deductMonth,
            deductYear: input.deductYear,
            status: { in: ["PENDING", "APPROVED", "DEDUCTING"] },
          },
        })) ??
        (await prisma.employeeAdvance.findFirst({
          where: {
            employeeId: input.employeeId,
            deductMonth: input.deductMonth,
            deductYear: input.deductYear,
            status: { in: ["PENDING", "APPROVED", "DEDUCTING"] },
          },
        }));
      if (existing) {
        warnings.push(`يوجد سلفة أخرى مسجلة لنفس الموظف لشهر ${input.deductMonth}/${input.deductYear}`);
      }

      assertOrOverride(warnings, input.force);
      const txDate = input.requestDate || new Date();
      const finalReason = withOverrideNote(input.reason, warnings) || "سلفة موظف";

      const advId = clientRequestId
        ? idempotentRecordId("adv", input.companyId, clientRequestId)
        : undefined;

      if (advId) {
        const existingTx = await tx.employeeAdvance.findUnique({
          where: { id: advId },
          include: { Employee: true },
        });
        if (existingTx) return existingTx;
      }

      const created = await tx.employeeAdvance.create({
        data: {
          ...(advId ? { id: advId } : {}),
          companyId: input.companyId,
          employeeId: input.employeeId,
          amount: input.amount,
          requestDate: txDate,
          deductMonth: input.deductMonth,
          deductYear: input.deductYear,
          reason: finalReason,
          status: "APPROVED",
          approvedBy: input.actorId ?? null,
          approvedAt: txDate,
        },
      });

      if (schedulePlan.schedules.length > 0) {
        await tx.employeeAdvanceSchedule.createMany({
          data: schedulePlan.schedules.map((s) => ({
            advanceId: created.id,
            companyId: input.companyId,
            employeeId: input.employeeId,
            month: s.month,
            year: s.year,
            amount: s.amount,
            status: "PENDING",
          })),
        });
      }

      if (input.actorId) {
        await postTreasuryTransaction(tx, {
          companyId: input.companyId,
          treasuryId: input.treasuryId || null,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: input.amount,
          transactionDate: txDate,
          description: finalReason,
          partyType: "EMPLOYEE",
          employeeId: input.employeeId,
          employeePaymentKind: "ADVANCE",
          advanceId: created.id,
          createdBy: input.actorId,
          allowNegativeOverride: true,
          clientRequestId: clientRequestId ? `hr-adv:${clientRequestId}` : null,
          // One entry per advance, not two. The voucher used to post its own
          // Dr 1201 / Cr 1001 while the HR journal posted Dr 1300 / Cr 1001, so
          // the cash box was credited twice for a single payout and the advance
          // landed on two different accounts. The HR journal below is the one
          // that stays: it carries the advance reference and the employee name.
          accounting: "skip",
        });

        // The advance is cash out and a claim on the employee, so it belongs in
        // the books: Dr سلف وعهد الموظفين 1300 / Cr الصندوق 1001.
        await postEmployeeAdvanceJournal(tx, {
          companyId: input.companyId,
          advanceId: created.id,
          amount: input.amount,
          date: txDate,
          employeeName: employee.fullNameAr || employee.fullName || "",
          description: finalReason,
        });
      }

      return tx.employeeAdvance.findUniqueOrThrow({
        where: { id: created.id },
        include: { Employee: true, Schedules: { orderBy: [{ year: "asc" }, { month: "asc" }] } },
      });
    },
    { timeout: 20000 },
  );
}

/**
 * Legacy helper for any pre-existing undisbursed advance records.
 * Immediately approves (if still PENDING) and disburses from the company treasury.
 */
export async function disburseAdvance(
  advanceId: string,
  disbursedBy: string,
  disbursementMethod?: string,
  treasuryAccountId?: string,
) {
  return auditTransaction(
    async (tx) => {
      const advance = await tx.employeeAdvance.findUnique({ where: { id: advanceId } });
      if (!advance) throw new Error("طلب السلفة غير موجود");
      if (advance.status === "REJECTED" || advance.status === "COMPLETED") {
        throw new Error("هذه السلفة ملغاة أو مسددة بالفعل");
      }
      if (advance.disbursedAt) {
        return advance;
      }

      await postTreasuryTransaction(tx, {
        companyId: advance.companyId,
        treasuryId: treasuryAccountId || advance.treasuryAccountId || null,
        direction: "OUT",
        voucherType: "PAYMENT",
        amount: advance.amount,
        transactionDate: new Date(),
        description: disbursementMethod
          ? `${advance.reason || "صرف سلفة موظف"} (${disbursementMethod})`
          : advance.reason || "صرف سلفة موظف",
        partyType: "EMPLOYEE",
        employeeId: advance.employeeId,
        employeePaymentKind: "ADVANCE",
        advanceId: advance.id,
        createdBy: disbursedBy,
        allowNegativeOverride: true,
      });

      return tx.employeeAdvance.findUniqueOrThrow({
        where: { id: advanceId },
        include: { Employee: true },
      });
    },
    { timeout: 20000 },
  );
}

export async function approveAdvance(advanceId: string, approvedBy: string) {
  const advance = await prisma.employeeAdvance.findUnique({ where: { id: advanceId } });
  if (!advance) throw new Error("طلب السلفة غير موجود");
  if (advance.status === "APPROVED") return advance;
  if (advance.status !== "PENDING") throw new Error("لا يمكن تفعيل سلفة منتهية أو ملغاة");

  return prisma.employeeAdvance.update({
    where: { id: advanceId },
    data: {
      status: "APPROVED",
      approvedBy,
      approvedAt: new Date(),
    },
  });
}

export async function rejectAdvance(advanceId: string, rejectedBy: string, reason?: string) {
  return cancelAdvance(advanceId, rejectedBy, reason);
}

export async function cancelAdvance(advanceId: string, actorId: string, reason?: string) {
  return auditTransaction(
    async (tx) => {
      const advance = await tx.employeeAdvance.findUnique({ where: { id: advanceId } });
      if (!advance) throw new Error("السلفة غير موجودة");
      if (advance.status === "COMPLETED" || advance.payrollItemId) {
        throw new Error("لا يمكن إلغاء سلفة مسددة أو مخصومة في كشف الرواتب");
      }
      if (advance.status === "REJECTED") {
        throw new Error("السلفة ملغاة بالفعل");
      }

      const relatedTxs = await tx.treasuryTransaction.findMany({
        where: { advanceId, status: "POSTED" },
        select: { id: true, voucherType: true, reversedTransactionId: true },
      });
      const reversedIds = new Set(
        relatedTxs.map((t) => t.reversedTransactionId).filter((id): id is string => Boolean(id)),
      );
      const activePayout = relatedTxs.find(
        (t) => t.voucherType === "PAYMENT" && !t.reversedTransactionId && !reversedIds.has(t.id),
      );

      if (activePayout) {
        await reverseTreasuryTransaction(tx, activePayout.id, actorId, reason || "إلغاء سلفة موظف");
        return tx.employeeAdvance.findUniqueOrThrow({
          where: { id: advanceId },
          include: { Employee: true },
        });
      }

      const cancelNote = reason ? ` [ملغاة: ${reason}]` : " [ملغاة]";
      return tx.employeeAdvance.update({
        where: { id: advanceId },
        data: {
          status: "REJECTED",
          approvedBy: advance.approvedBy ?? actorId,
          approvedAt: advance.approvedAt ?? new Date(),
          disbursedBy: null,
          disbursedAt: null,
          disbursementMethod: null,
          treasuryAccountId: null,
          reason: `${advance.reason}${cancelNote}`.trim(),
        },
        include: { Employee: true },
      });
    },
    { timeout: 20000 },
  );
}

export async function repayAdvance(
  advanceId: string,
  actorId: string,
  notes?: string,
  options?: RepaymentTreasuryOptions,
) {
  return auditTransaction(
    async (tx) => {
      const advance = await tx.employeeAdvance.findUnique({ where: { id: advanceId } });
      if (!advance) throw new Error("طلب السلفة غير موجود");
      if (advance.status === "COMPLETED") throw new Error("السلفة مسددة ومغلقة بالفعل مسبقاً");
      if (advance.status === "REJECTED") throw new Error("لا يمكن سداد سلفة ملغاة");

      const now = new Date();
      const appendNote = notes ? ` [تم السداد نقداً: ${notes}]` : " [تم السداد نقداً مباشرة]";
      const updatedReason = advance.reason ? `${advance.reason}${appendNote}` : appendNote.trim();

      if (advance.disbursedAt) {
        await postTreasuryTransaction(tx, {
          companyId: advance.companyId,
          treasuryId: options?.treasuryId || advance.treasuryAccountId || null,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: advance.amount,
          transactionDate: now,
          description: notes ? `سداد سلفة نقداً: ${notes}` : `سداد سلفة موظف نقداً`,
          partyType: "EMPLOYEE",
          employeeId: advance.employeeId,
          employeePaymentKind: "ADVANCE",
          advanceId: advance.id,
          createdBy: actorId,
          skipSideEffects: true,
          allowNegativeOverride: true,
          clientRequestId: options?.clientRequestId
            ? `repay-adv:${options.clientRequestId}`
            : null,
        });
      }

      return tx.employeeAdvance.update({
        where: { id: advanceId },
        data: {
          status: "COMPLETED",
          approvedBy: advance.approvedBy || actorId,
          approvedAt: advance.approvedAt || now,
          disbursedAt: advance.disbursedAt || now,
          disbursedBy: advance.disbursedBy || actorId,
          reason: updatedReason,
        },
        include: { Employee: true },
      });
    },
    { timeout: 20000 },
  );
}

// ───────────────────────────────────────────────
const ADVANCE_RICH_INCLUDE = {
  Employee: {
    select: {
      id: true,
      code: true,
      fullName: true,
      fullNameAr: true,
      baseSalary: true,
      companyId: true,
      Department: { select: { name: true, nameAr: true } },
      JobTitle: { select: { title: true, titleAr: true } },
    },
  },
  Company: { select: { id: true, name: true, nameAr: true } },
  PayrollItem: {
    select: {
      id: true,
      payrollRunId: true,
      PayrollRun: {
        select: {
          id: true,
          Period: { select: { month: true, year: true } },
        },
      },
    },
  },
  treasuryTransactions: {
    select: {
      id: true,
      voucherNumber: true,
      direction: true,
      voucherType: true,
      amount: true,
      status: true,
      transactionDate: true,
      balanceAfter: true,
      description: true,
      treasuryId: true,
      reversedTransactionId: true,
      treasury: { select: { id: true, name: true, type: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
  Schedules: { orderBy: [{ year: "asc" as const }, { month: "asc" as const }] },
};

export interface UpdateAdvanceInput {
  employeeId?: string;
  treasuryId?: string | null;
  amount?: number;
  reason?: string;
  deductMonth?: number;
  deductYear?: number;
  requestDate?: Date | null;
  force?: boolean;
}

export async function updateAdvance(
  advanceId: string,
  actorId: string,
  data: UpdateAdvanceInput,
) {
  const existing = await prisma.employeeAdvance.findUnique({ where: { id: advanceId } });
  if (!existing) throw new Error("السلفة غير موجودة");
  if (existing.payrollItemId) throw new Error("لا يمكن تعديل سلفة تم خصمها في كشف الرواتب");
  if (existing.status === "COMPLETED") throw new Error("لا يمكن تعديل سلفة مسددة ومغلقة");
  if (existing.status === "REJECTED") throw new Error("لا يمكن تعديل سلفة ملغاة");

  const nextEmployeeId = data.employeeId ? String(data.employeeId).trim() : existing.employeeId;
  const amount = data.amount !== undefined ? Number(data.amount) : existing.amount;
  const deductMonth = data.deductMonth !== undefined ? Number(data.deductMonth) : existing.deductMonth;
  const deductYear = data.deductYear !== undefined ? Number(data.deductYear) : existing.deductYear;
  const nextRequestDate = data.requestDate ? new Date(data.requestDate) : existing.requestDate;

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("يرجى إدخال مبلغ سلفة صحيح أكبر من صفر");
  }
  if (
    deductMonth == null ||
    deductYear == null ||
    !Number.isInteger(deductMonth) ||
    deductMonth < 1 ||
    deductMonth > 12 ||
    !Number.isInteger(deductYear) ||
    deductYear < 2000 ||
    deductYear > 2100
  ) {
    throw new Error("شهر أو سنة الخصم غير صحيحة");
  }
  if (Number.isNaN(nextRequestDate.getTime())) {
    throw new Error("تاريخ السلفة غير صحيح");
  }

  const employee = await prisma.employee.findUnique({ where: { id: nextEmployeeId } });
  if (!employee) throw new Error("الموظف غير موجود");
  if (employee.companyId !== existing.companyId) {
    throw new Error("الموظف المختار لا يتبع نفس الشركة");
  }

  const rawReason = data.reason !== undefined ? String(data.reason).trim() : existing.reason;
  const cleanReason = rawReason || "سلفة موظف";

  const warnings: string[] = [];
  const checkCaps =
    Math.abs(amount - existing.amount) > 0.005 ||
    nextEmployeeId !== existing.employeeId ||
    deductMonth !== existing.deductMonth ||
    deductYear !== existing.deductYear;

  if (checkCaps) {
    if (employee.status !== "ACTIVE") warnings.push("الموظف ليس على رأس العمل");
    const settings = await getCompanyHrSettings(existing.companyId);
    if (!employee.baseSalary || employee.baseSalary <= 0) {
      warnings.push("الراتب الأساسي للموظف غير محدد (صفر) فلم يتم التحقق من الحد الأقصى للسلفة");
    } else {
      const maxAllowed = (employee.baseSalary * settings.maxAdvancePercentOfSalary) / 100;
      if (amount > maxAllowed) {
        warnings.push(
          `المبلغ المطلوب (${amount.toLocaleString()} ج.م) يتجاوز الحد الأقصى للسلفة المسموح به (${settings.maxAdvancePercentOfSalary}% من الراتب الأساسي = ${maxAllowed.toLocaleString()} ج.م)`,
        );
      }
    }

    const duplicate = await prisma.employeeAdvance.findFirst({
      where: {
        id: { not: advanceId },
        employeeId: nextEmployeeId,
        deductMonth,
        deductYear,
        status: { in: ["PENDING", "APPROVED", "DEDUCTING"] },
      },
    });
    if (duplicate) {
      warnings.push(`يوجد سلفة أخرى مسجلة لنفس الموظف لشهر ${deductMonth}/${deductYear}`);
    }
    assertOrOverride(warnings, data.force);
  }

  const finalReason = withOverrideNote(cleanReason, warnings) || "سلفة موظف";

  return auditTransaction(
    async (tx) => {
      const advance = await tx.employeeAdvance.findUnique({ where: { id: advanceId } });
      if (!advance) throw new Error("السلفة غير موجودة");
      if (advance.payrollItemId) throw new Error("لا يمكن تعديل سلفة تم خصمها في كشف الرواتب");
      if (advance.status === "COMPLETED") throw new Error("لا يمكن تعديل سلفة مسددة ومغلقة");
      if (advance.status === "REJECTED") throw new Error("لا يمكن تعديل سلفة ملغاة");

      const relatedTxs = await tx.treasuryTransaction.findMany({
        where: { advanceId, status: "POSTED" },
        select: {
          id: true,
          treasuryId: true,
          voucherType: true,
          amount: true,
          employeeId: true,
          reversedTransactionId: true,
        },
      });
      const reversedIds = new Set(
        relatedTxs.map((t) => t.reversedTransactionId).filter((id): id is string => Boolean(id)),
      );
      const activeReceipt = relatedTxs.find(
        (t) => t.voucherType === "RECEIPT" && !t.reversedTransactionId && !reversedIds.has(t.id),
      );
      if (activeReceipt) {
        throw new Error("لا يمكن تعديل سلفة تم تسجيل سداد نقدي لها");
      }

      const activePayout = relatedTxs.find(
        (t) => t.voucherType === "PAYMENT" && !t.reversedTransactionId && !reversedIds.has(t.id),
      );

      if (!activePayout) {
        await tx.employeeAdvance.update({
          where: { id: advanceId },
          data: {
            employeeId: nextEmployeeId,
            amount,
            reason: finalReason,
            deductMonth,
            deductYear,
            requestDate: nextRequestDate,
            ...(data.treasuryId !== undefined ? { treasuryAccountId: data.treasuryId || null } : {}),
          },
        });
      } else {
        const nextTreasuryId =
          data.treasuryId !== undefined && data.treasuryId
            ? data.treasuryId
            : activePayout.treasuryId;
        const needsFinancialRepost =
          Math.abs(activePayout.amount - amount) > 0.005 ||
          nextTreasuryId !== activePayout.treasuryId ||
          nextEmployeeId !== activePayout.employeeId;

        if (!needsFinancialRepost) {
          await tx.employeeAdvance.update({
            where: { id: advanceId },
            data: {
              reason: finalReason,
              deductMonth,
              deductYear,
              requestDate: nextRequestDate,
            },
          });
          await tx.treasuryTransaction.update({
            where: { id: activePayout.id },
            data: {
              description: finalReason,
              transactionDate: nextRequestDate,
            },
          });
        } else {
          await reverseTreasuryTransaction(tx, activePayout.id, actorId, "تعديل بيانات السلفة");
          await tx.employeeAdvance.update({
            where: { id: advanceId },
            data: {
              employeeId: nextEmployeeId,
              amount,
              reason: finalReason,
              deductMonth,
              deductYear,
              requestDate: nextRequestDate,
              status: "APPROVED",
              approvedBy: advance.approvedBy ?? actorId,
              approvedAt: advance.approvedAt ?? new Date(),
            },
          });
          await postTreasuryTransaction(tx, {
            companyId: advance.companyId,
            treasuryId: nextTreasuryId,
            direction: "OUT",
            voucherType: "PAYMENT",
            amount,
            transactionDate: nextRequestDate,
            description: finalReason,
            partyType: "EMPLOYEE",
            employeeId: nextEmployeeId,
            employeePaymentKind: "ADVANCE",
            advanceId: advance.id,
            createdBy: actorId,
            allowNegativeOverride: true,
          });
        }
      }

      // Rebuild pending schedules when advance is still not deducted.
      const schedApi = (tx as unknown as { employeeAdvanceSchedule?: { count: (args: unknown) => Promise<number>; deleteMany: (args: unknown) => Promise<unknown>; createMany: (args: unknown) => Promise<unknown> } }).employeeAdvanceSchedule;
      const deductedCount = schedApi ? await schedApi.count({ where: { advanceId, status: "DEDUCTED" } }) : 0;
      if (deductedCount > 0) {
        throw new Error("لا يمكن تعديل سلفة تم خصم جزء منها في الرواتب. البديل الصحيح: إنشاء سلفة جديدة للفرق أو تسوية من شاشة الرواتب.");
      }
      await schedApi?.deleteMany({ where: { advanceId, status: "PENDING" } });
      const empForPlan = await tx.employee.findUnique({ where: { id: nextEmployeeId }, select: { baseSalary: true } });
      const plan = await buildAdvanceSchedulePlan({
        companyId: advance.companyId,
        employeeId: nextEmployeeId,
        salary: Number(empForPlan?.baseSalary || 0),
        amount,
        startMonth: deductMonth!,
        startYear: deductYear!,
        excludeAdvanceId: advanceId,
      }, tx as unknown as { employeeAdvanceSchedule?: { aggregate: typeof prisma.employeeAdvanceSchedule.aggregate } });
      if (plan.schedules.length > 0) {
        await schedApi?.createMany({
          data: plan.schedules.map((sc) => ({
            advanceId,
            companyId: advance.companyId,
            employeeId: nextEmployeeId,
            month: sc.month,
            year: sc.year,
            amount: sc.amount,
            status: "PENDING",
          })),
        });
      }

      return tx.employeeAdvance.findUniqueOrThrow({
        where: { id: advanceId },
        include: ADVANCE_RICH_INCLUDE,
      });
    },
    { timeout: 20000 },
  );
}

export async function deleteAdvance(advanceId: string, actorId: string) {
  return auditTransaction(
    async (tx) => {
      const advance = await tx.employeeAdvance.findUnique({ where: { id: advanceId } });
      if (!advance) throw new Error("السلفة غير موجودة");
      if (advance.payrollItemId) throw new Error("لا يمكن حذف سلفة تم خصمها في كشف الرواتب");
      if (advance.status === "COMPLETED") throw new Error("لا يمكن حذف سلفة مسددة ومغلقة");

      const relatedTxs = await tx.treasuryTransaction.findMany({
        where: { advanceId, status: "POSTED" },
        select: { id: true, voucherType: true, reversedTransactionId: true },
      });
      const reversedIds = new Set(
        relatedTxs.map((t) => t.reversedTransactionId).filter((id): id is string => Boolean(id)),
      );
      const activeReceipt = relatedTxs.find(
        (t) => t.voucherType === "RECEIPT" && !t.reversedTransactionId && !reversedIds.has(t.id),
      );
      if (activeReceipt) {
        throw new Error("لا يمكن حذف سلفة تم تسجيل سداد نقدي لها");
      }

      const activePayouts = relatedTxs.filter(
        (t) => t.voucherType === "PAYMENT" && !t.reversedTransactionId && !reversedIds.has(t.id),
      );
      await (tx as unknown as { employeeAdvanceSchedule: { deleteMany: (args: unknown) => Promise<unknown> } }).employeeAdvanceSchedule.deleteMany({ where: { advanceId } }); // deleteAdvance schedule cleanup
      for (const payout of activePayouts) {
        await reverseTreasuryTransaction(tx, payout.id, actorId, "حذف سلفة موظف");
      }

      await tx.treasuryTransaction.deleteMany({ where: { advanceId, status: { not: "POSTED" } } });
      // The advance's ledger entry goes with the advance.
      await deleteEmployeeAdvanceJournal(tx, advanceId);
      await tx.employeeAdvance.delete({ where: { id: advanceId } });
      return { ok: true, id: advanceId };
    },
    { timeout: 20000 },
  );
}

// LOANS & INSTALLMENTS (القروض المجدولة والأقساط)
// ───────────────────────────────────────────────

export async function createLoan(input: CreateLoanInput) {
  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 120)
      : null;

  if (clientRequestId) {
    const existingByRequest = await prisma.employeeLoan.findUnique({
      where: { id: idempotentRecordId("loan", input.companyId, clientRequestId) },
      include: {
        Installments: { orderBy: { installmentNo: "asc" } },
        Employee: true,
      },
    });
    if (existingByRequest) return existingByRequest;
  }

  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
  });

  if (!employee) throw new Error("الموظف غير موجود");
  if (!Number.isInteger(input.installmentCount) || input.installmentCount <= 0) {
    throw new Error("عدد الأقساط يجب أن يكون أكبر من صفر");
  }
  if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
    throw new Error("مبلغ القرض يجب أن يكون أكبر من صفر");
  }
  if (Number.isNaN(new Date(input.startDate).getTime())) {
    throw new Error("تاريخ بداية القرض غير صحيح");
  }

  const warnings: string[] = [];
  if (employee.status !== "ACTIVE") warnings.push("الموظف ليس على رأس العمل");

  const settings = await getCompanyHrSettings(input.companyId);

  const activeLoans = await prisma.employeeLoan.count({
    where: {
      employeeId: input.employeeId,
      status: { in: ["APPROVED", "DEDUCTING"] },
    },
  });
  if (activeLoans >= settings.maxActiveLoansPerEmployee) {
    warnings.push(
      `الموظف لديه بالفعل (${activeLoans}) قرض نشط. الحد الأقصى للقروض المتزامنة هو (${settings.maxActiveLoansPerEmployee})`,
    );
  }

  const maxLoanAllowed = employee.baseSalary * settings.maxLoanSalaryMultiple;
  if (input.totalAmount > maxLoanAllowed) {
    warnings.push(
      `مبلغ القرض (${input.totalAmount.toLocaleString()} ج.م) يتجاوز الحد المسموح به (${settings.maxLoanSalaryMultiple} أضعاف الراتب الأساسي = ${maxLoanAllowed.toLocaleString()} ج.م)`,
    );
  }

  assertOrOverride(warnings, input.force);
  const loanReason = withOverrideNote(input.reason, warnings) || "قرض موظف";

  const installmentData = calculateInstallments(
    input.totalAmount,
    input.installmentCount,
    input.startDate,
  );
  const baseMonthly = installmentData[0]?.amount || 0;
  const txDate = input.transactionDate || new Date();

  return auditTransaction(
    async (tx) => {
      const loanId = clientRequestId
        ? idempotentRecordId("loan", input.companyId, clientRequestId)
        : undefined;

      if (loanId) {
        const existingTx = await tx.employeeLoan.findUnique({
          where: { id: loanId },
          include: {
            Installments: { orderBy: { installmentNo: "asc" } },
            Employee: true,
          },
        });
        if (existingTx) return existingTx;
      }

      const loan = await tx.employeeLoan.create({
        data: {
          ...(loanId ? { id: loanId } : {}),
          companyId: input.companyId,
          employeeId: input.employeeId,
          totalAmount: input.totalAmount,
          installmentCount: input.installmentCount,
          monthlyAmount: baseMonthly,
          startDate: input.startDate,
          reason: loanReason,
          status: input.actorId ? "APPROVED" : "DEDUCTING",
          approvedBy: input.actorId ?? null,
          approvedAt: txDate,
        },
      });

      await tx.loanInstallment.createMany({
        data: installmentData.map((inst) => ({
          loanId: loan.id,
          installmentNo: inst.installmentNo,
          amount: inst.amount,
          dueDate: inst.dueDate,
          status: inst.status,
        })),
      });

      if (input.actorId) {
        await postTreasuryTransaction(tx, {
          companyId: input.companyId,
          treasuryId: input.treasuryId || null,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: input.totalAmount,
          transactionDate: txDate,
          description: loanReason,
          partyType: "EMPLOYEE",
          employeeId: input.employeeId,
          employeePaymentKind: "LOAN",
          loanId: loan.id,
          createdBy: input.actorId,
          allowNegativeOverride: true,
          clientRequestId: clientRequestId ? `hr-loan:${clientRequestId}` : null,
        });
      }

      return tx.employeeLoan.findUniqueOrThrow({
        where: { id: loan.id },
        include: {
          Installments: { orderBy: { installmentNo: "asc" } },
          Employee: true,
        },
      });
    },
    { timeout: 20000 },
  );
}

export async function approveLoan(loanId: string, approvedBy: string) {
  const loan = await prisma.employeeLoan.findUnique({ where: { id: loanId } });
  if (!loan) throw new Error("القرض غير موجود");
  if (loan.status === "APPROVED" || loan.status === "DEDUCTING") return loan;
  if (loan.status !== "PENDING") throw new Error("لا يمكن تفعيل قرض منتهي أو ملغى");

  return prisma.employeeLoan.update({
    where: { id: loanId },
    data: {
      status: "APPROVED",
      approvedBy,
      approvedAt: new Date(),
    },
  });
}

export async function rejectLoan(loanId: string, rejectedBy: string, reason?: string) {
  return cancelLoan(loanId, rejectedBy, reason);
}

export async function cancelLoan(loanId: string, actorId: string, reason?: string) {
  return auditTransaction(
    async (tx) => {
      const loan = await tx.employeeLoan.findUnique({
        where: { id: loanId },
        include: { Installments: true },
      });
      if (!loan) throw new Error("القرض غير موجود");
      if (loan.status === "COMPLETED") {
        throw new Error("لا يمكن إلغاء قرض مسدد بالكامل");
      }
      if (loan.status === "REJECTED") {
        throw new Error("القرض ملغى بالفعل");
      }
      const hasPaidInstallment = loan.Installments.some(
        (i) => i.status === "PAID" || i.payrollItemId !== null,
      );
      if (hasPaidInstallment) {
        throw new Error("لا يمكن إلغاء قرض تم سداد أو خصم أحد أقساطه");
      }

      const relatedTxs = await tx.treasuryTransaction.findMany({
        where: { loanId, status: "POSTED" },
        select: { id: true, voucherType: true, reversedTransactionId: true },
      });
      const reversedIds = new Set(
        relatedTxs.map((t) => t.reversedTransactionId).filter((id): id is string => Boolean(id)),
      );
      const activePayout = relatedTxs.find(
        (t) => t.voucherType === "PAYMENT" && !t.reversedTransactionId && !reversedIds.has(t.id),
      );

      if (activePayout) {
        await reverseTreasuryTransaction(tx, activePayout.id, actorId, reason || "إلغاء قرض موظف");
        return tx.employeeLoan.findUniqueOrThrow({
          where: { id: loanId },
          include: { Installments: { orderBy: { installmentNo: "asc" } }, Employee: true },
        });
      }

      const cancelNote = reason ? ` [ملغى: ${reason}]` : " [ملغى]";
      return tx.employeeLoan.update({
        where: { id: loanId },
        data: {
          status: "REJECTED",
          approvedBy: loan.approvedBy ?? actorId,
          approvedAt: loan.approvedAt ?? new Date(),
          disbursedBy: null,
          disbursedAt: null,
          disbursementMethod: null,
          treasuryAccountId: null,
          reason: `${loan.reason}${cancelNote}`.trim(),
        },
        include: { Installments: { orderBy: { installmentNo: "asc" } }, Employee: true },
      });
    },
    { timeout: 20000 },
  );
}

/**
 * Legacy helper for any pre-existing undisbursed loan records.
 */
export async function disburseLoan(
  loanId: string,
  disbursedBy: string,
  disbursementMethod?: string,
  treasuryAccountId?: string,
) {
  return auditTransaction(
    async (tx) => {
      const loan = await tx.employeeLoan.findUnique({ where: { id: loanId } });
      if (!loan) throw new Error("القرض غير موجود");
      if (loan.status === "REJECTED" || loan.status === "COMPLETED") {
        throw new Error("القرض ملغى أو مسدد بالفعل");
      }
      if (loan.disbursedAt) {
        return loan;
      }

      await postTreasuryTransaction(tx, {
        companyId: loan.companyId,
        treasuryId: treasuryAccountId || loan.treasuryAccountId || null,
        direction: "OUT",
        voucherType: "PAYMENT",
        amount: loan.totalAmount,
        transactionDate: new Date(),
        description: disbursementMethod
          ? `${loan.reason || "صرف قرض موظف"} (${disbursementMethod})`
          : loan.reason || "صرف قرض موظف",
        partyType: "EMPLOYEE",
        employeeId: loan.employeeId,
        employeePaymentKind: "LOAN",
        loanId: loan.id,
        createdBy: disbursedBy,
        allowNegativeOverride: true,
      });

      return tx.employeeLoan.findUniqueOrThrow({
        where: { id: loanId },
        include: { Installments: { orderBy: { installmentNo: "asc" } }, Employee: true },
      });
    },
    { timeout: 20000 },
  );
}

export async function postponeInstallment(installmentId: string, actorId: string, reason: string) {
  const inst = await prisma.loanInstallment.findUnique({
    where: { id: installmentId },
    include: { Loan: { include: { Installments: { orderBy: { installmentNo: "desc" } } } } },
  });

  if (!inst) throw new Error("القسط غير موجود");
  if (inst.status !== "PENDING_PAY") {
    throw new Error("لا يمكن تأجيل قسط غير مستحق (مسدد أو مؤجل مسبقاً)");
  }

  // Find maximum installment number and latest due date
  const lastInst = inst.Loan.Installments[0];
  const nextNo = (lastInst?.installmentNo || inst.installmentNo) + 1;
  const nextDate = addMonths(lastInst ? new Date(lastInst.dueDate) : new Date(inst.dueDate), 1);

  return auditTransaction(async (tx) => {
    // 1. Mark current installment as POSTPONED
    await tx.loanInstallment.update({
      where: { id: installmentId },
      data: {
        status: "POSTPONED",
        postponedReason: reason,
        postponedAt: new Date(),
        postponedBy: actorId,
      },
    });

    // 2. Add new installment at the end of the loan schedule
    const appended = await tx.loanInstallment.create({
      data: {
        loanId: inst.loanId,
        installmentNo: nextNo,
        amount: inst.amount,
        dueDate: nextDate,
        status: "PENDING_PAY",
      },
    });

    // 3. Update loan's installment count
    await tx.employeeLoan.update({
      where: { id: inst.loanId },
      data: { installmentCount: { increment: 1 } },
    });

    return appended;
  });
}

export async function earlyPayoffInstallment(
  installmentId: string,
  actorId: string,
  paidDate: Date = new Date(),
  options?: RepaymentTreasuryOptions,
) {
  const inst = await prisma.loanInstallment.findUnique({
    where: { id: installmentId },
    include: { Loan: { include: { Installments: true } } },
  });

  if (!inst) throw new Error("القسط غير موجود");
  if (inst.status !== "PENDING_PAY") throw new Error("القسط ليس في حالة انتظار السداد");

  return auditTransaction(
    async (tx) => {
      if (inst.Loan.disbursedAt) {
        await postTreasuryTransaction(tx, {
          companyId: inst.Loan.companyId,
          treasuryId: options?.treasuryId || inst.Loan.treasuryAccountId || null,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: inst.amount,
          transactionDate: paidDate,
          description: `سداد قسط قرض رقم ${inst.installmentNo} نقداً`,
          partyType: "EMPLOYEE",
          employeeId: inst.Loan.employeeId,
          employeePaymentKind: "LOAN",
          loanId: inst.loanId,
          createdBy: actorId,
          skipSideEffects: true,
          allowNegativeOverride: true,
          clientRequestId: options?.clientRequestId
            ? `repay-inst:${options.clientRequestId}`
            : null,
        });
      }

      const updatedInst = await tx.loanInstallment.update({
        where: { id: installmentId },
        data: {
          status: "PAID",
          paidDate,
          paidMonth: paidDate.getMonth() + 1,
          paidYear: paidDate.getFullYear(),
        },
      });

      // Check if all installments for this loan are now paid
      const remainingPending = inst.Loan.Installments.filter(
        (i) => i.id !== installmentId && i.status === "PENDING_PAY",
      );

      if (remainingPending.length === 0) {
        await tx.employeeLoan.update({
          where: { id: inst.loanId },
          data: { status: "COMPLETED" },
        });
      }

      return updatedInst;
    },
    { timeout: 20000 },
  );
}

export async function earlyPayoffLoan(
  loanId: string,
  actorId: string,
  paidDate: Date = new Date(),
  options?: RepaymentTreasuryOptions,
) {
  const loan = await prisma.employeeLoan.findUnique({
    where: { id: loanId },
    include: { Installments: { where: { status: "PENDING_PAY" } } },
  });

  if (!loan) throw new Error("القرض غير موجود");
  const remainingAmount =
    Math.round(loan.Installments.reduce((sum, i) => sum + i.amount, 0) * 100) / 100;
  if (loan.Installments.length === 0 || remainingAmount <= 0) {
    throw new Error("القرض مسدد بالكامل مسبقاً");
  }

  return auditTransaction(
    async (tx) => {
      const month = paidDate.getMonth() + 1;
      const year = paidDate.getFullYear();

      if (loan.disbursedAt) {
        await postTreasuryTransaction(tx, {
          companyId: loan.companyId,
          treasuryId: options?.treasuryId || loan.treasuryAccountId || null,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: remainingAmount,
          transactionDate: paidDate,
          description: `سداد كامل المتبقي من القرض نقداً`,
          partyType: "EMPLOYEE",
          employeeId: loan.employeeId,
          employeePaymentKind: "LOAN",
          loanId: loan.id,
          createdBy: actorId,
          skipSideEffects: true,
          allowNegativeOverride: true,
          clientRequestId: options?.clientRequestId
            ? `repay-loan:${options.clientRequestId}`
            : null,
        });
      }

      await tx.loanInstallment.updateMany({
        where: { loanId, status: "PENDING_PAY" },
        data: {
          status: "PAID",
          paidDate,
          paidMonth: month,
          paidYear: year,
        },
      });

      return tx.employeeLoan.update({
        where: { id: loanId },
        data: { status: "COMPLETED" },
      });
    },
    { timeout: 20000 },
  );
}

export async function getEmployeeLoanSummary(employeeId: string) {
  const [loans, advances] = await Promise.all([
    prisma.employeeLoan.findMany({
      where: { employeeId },
      include: { Installments: { orderBy: { installmentNo: "asc" } } },
    }),
    prisma.employeeAdvance.findMany({
      where: { employeeId },
      orderBy: { requestDate: "desc" },
    }),
  ]);

  let totalLoansAmount = 0;
  let totalLoansPaid = 0;
  let totalLoansRemaining = 0;
  let pendingInstallmentsCount = 0;

  for (const loan of loans) {
    if (loan.status === "REJECTED") continue;
    totalLoansAmount += loan.totalAmount;
    for (const inst of loan.Installments) {
      if (inst.status === "PAID") {
        totalLoansPaid += inst.amount;
      } else if (inst.status === "PENDING_PAY") {
        totalLoansRemaining += inst.amount;
        pendingInstallmentsCount++;
      }
    }
  }

  let totalAdvancesAmount = 0;
  let totalAdvancesPaid = 0;
  let totalAdvancesRemaining = 0;

  for (const adv of advances) {
    if (adv.status === "COMPLETED") {
      totalAdvancesAmount += adv.amount;
      totalAdvancesPaid += adv.amount;
    } else if (["PENDING", "APPROVED", "DEDUCTING"].includes(adv.status)) {
      totalAdvancesAmount += adv.amount;
      totalAdvancesRemaining += adv.amount;
    }
  }

  return {
    loans: {
      count: loans.filter((l) => l.status !== "REJECTED").length,
      totalAmount: Math.round(totalLoansAmount * 100) / 100,
      paidAmount: Math.round(totalLoansPaid * 100) / 100,
      remainingAmount: Math.round(totalLoansRemaining * 100) / 100,
      pendingInstallmentsCount,
      list: loans,
    },
    advances: {
      count: advances.filter((a) => a.status !== "REJECTED").length,
      totalAmount: Math.round(totalAdvancesAmount * 100) / 100,
      paidAmount: Math.round(totalAdvancesPaid * 100) / 100,
      remainingAmount: Math.round(totalAdvancesRemaining * 100) / 100,
      list: advances,
    },
  };
}
