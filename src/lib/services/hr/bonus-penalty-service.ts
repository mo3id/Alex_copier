/**
 * Employee Bonuses & Penalties Service
 *
 * Manages incentives, performance bonuses, administrative penalties,
 * disciplinary deductions, percentage/fixed calculations, and approval flows.
 */
import { prisma } from "@/lib/prisma";
import { AdvanceStatus, Prisma } from "@/generated/prisma/client";
import { getCompanyHrSettings } from "./hr-settings-service";
import { assertOrOverride, withOverrideNote } from "./rule-warning";
import { idempotentRecordId } from "@/lib/treasury";

export interface CreateBonusInput {
  companyId: string;
  employeeId: string;
  title: string;
  bonusType?: string;
  calcType: "FIXED_AMOUNT" | "PERCENTAGE_OF_BASIC";
  percentage?: number;
  amount?: number;
  targetMonth: number;
  targetYear: number;
  reason?: string;
  actorId?: string;
  clientRequestId?: string | null;
  force?: boolean;
}

export interface CreatePenaltyInput {
  companyId: string;
  employeeId: string;
  title: string;
  penaltyType?: string;
  calcType: "FIXED_AMOUNT" | "DAILY_RATE";
  deductionDays?: number;
  amount?: number;
  targetMonth: number;
  targetYear: number;
  reason: string;
  actorId?: string;
  clientRequestId?: string | null;
  force?: boolean;
}

// ───────────────────────────────────────────────
// BONUSES (الحوافز والمكافآت)
// ───────────────────────────────────────────────

export async function createBonus(input: CreateBonusInput) {
  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 120)
      : null;
  const bonusId = clientRequestId ? idempotentRecordId("bon", input.companyId, clientRequestId) : undefined;

  if (bonusId) {
    const existing = await prisma.employeeBonus.findUnique({
      where: { id: bonusId },
      include: { Employee: true },
    });
    if (existing) return existing;
  }

  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
  });

  if (!employee) throw new Error("الموظف غير موجود");
  const warnings: string[] = [];
  if (employee.status !== "ACTIVE") warnings.push("الموظف ليس على رأس العمل");

  let calculatedAmount = input.amount || 0;

  if (input.calcType === "PERCENTAGE_OF_BASIC") {
    if (!input.percentage || input.percentage <= 0) {
      throw new Error("نسبة الحافز يجب أن تكون أكبر من صفر");
    }
    calculatedAmount = Math.round(((employee.baseSalary * input.percentage) / 100) * 100) / 100;
  } else {
    if (calculatedAmount <= 0) {
      throw new Error("مبلغ الحافز يجب أن يكون أكبر من صفر");
    }
  }

  assertOrOverride(warnings, input.force);

  return prisma.employeeBonus.create({
    data: {
      ...(bonusId ? { id: bonusId } : {}),
      companyId: input.companyId,
      employeeId: input.employeeId,
      title: input.title,
      bonusType: input.bonusType || "PERFORMANCE",
      calcType: input.calcType,
      percentage: input.percentage || null,
      amount: calculatedAmount,
      targetMonth: input.targetMonth,
      targetYear: input.targetYear,
      reason: warnings.length ? withOverrideNote(input.reason, warnings) : input.reason || null,
      status: "APPROVED",
      approvedBy: input.actorId ?? null,
      approvedAt: new Date(),
    },
    include: { Employee: true },
  });
}

export async function approveBonus(bonusId: string, approvedBy: string) {
  const bonus = await prisma.employeeBonus.findUnique({ where: { id: bonusId } });
  if (!bonus) throw new Error("الحافز غير موجود");
  if (bonus.status === "APPROVED") return bonus;
  if (bonus.status !== "PENDING") throw new Error("لا يمكن تفعيل حافز منتهي أو ملغى");

  return prisma.employeeBonus.update({
    where: { id: bonusId },
    data: {
      status: "APPROVED",
      approvedBy,
      approvedAt: new Date(),
    },
  });
}

export async function rejectBonus(bonusId: string, rejectedBy: string, reason?: string) {
  const bonus = await prisma.employeeBonus.findUnique({ where: { id: bonusId } });
  if (!bonus) throw new Error("الحافز غير موجود");
  if (bonus.status === "COMPLETED" || bonus.payrollItemId) {
    throw new Error("لا يمكن إلغاء حافز تم صرفه بالفعل في مسير الرواتب");
  }
  if (bonus.status === "REJECTED") {
    throw new Error("الحافز ملغى بالفعل");
  }

  return prisma.employeeBonus.update({
    where: { id: bonusId },
    data: {
      status: "REJECTED",
      approvedBy: rejectedBy,
      approvedAt: new Date(),
      reason: reason ? `${bonus.reason || ""} [ملغى: ${reason}]`.trim() : bonus.reason,
    },
  });
}

export async function getBonuses(
  companyId: string | { in: string[] } | null | undefined,
  filters: { employeeId?: string; month?: number; year?: number; status?: AdvanceStatus }
) {
  const where: Prisma.EmployeeBonusWhereInput = companyId ? { companyId } : {};
  if (filters.employeeId) where.employeeId = filters.employeeId;
  if (filters.month) where.targetMonth = filters.month;
  if (filters.year) where.targetYear = filters.year;
  if (filters.status) where.status = filters.status;

  return prisma.employeeBonus.findMany({
    where,
    orderBy: [{ targetYear: "desc" }, { targetMonth: "desc" }, { createdAt: "desc" }],
    include: {
      Employee: {
        select: { id: true, code: true, fullName: true, fullNameAr: true, baseSalary: true },
      },
    },
  });
}

// ───────────────────────────────────────────────
// PENALTIES (الخصومات والجزاءات)
// ───────────────────────────────────────────────

export async function createPenalty(input: CreatePenaltyInput) {
  const clientRequestId =
    typeof input.clientRequestId === "string" && input.clientRequestId.trim()
      ? input.clientRequestId.trim().slice(0, 120)
      : null;
  const penaltyId = clientRequestId ? idempotentRecordId("pen", input.companyId, clientRequestId) : undefined;

  if (penaltyId) {
    const existing = await prisma.employeePenalty.findUnique({
      where: { id: penaltyId },
      include: { Employee: true },
    });
    if (existing) return existing;
  }

  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
  });

  if (!employee) throw new Error("الموظف غير موجود");
  const warnings: string[] = [];
  if (employee.status !== "ACTIVE") warnings.push("الموظف ليس على رأس العمل");

  let calculatedAmount = input.amount || 0;

  if (input.calcType === "DAILY_RATE") {
    if (!input.deductionDays || input.deductionDays <= 0) {
      throw new Error("عدد أيام الخصم يجب أن يكون أكبر من صفر");
    }
    const settings = await getCompanyHrSettings(input.companyId);
    const dailyRate = settings.standardWorkingDays > 0 ? employee.baseSalary / settings.standardWorkingDays : 0;
    calculatedAmount = Math.round(dailyRate * input.deductionDays * 100) / 100;
  } else {
    if (calculatedAmount <= 0) {
      throw new Error("مبلغ الخصم يجب أن يكون أكبر من صفر");
    }
  }

  assertOrOverride(warnings, input.force);

  return prisma.employeePenalty.create({
    data: {
      ...(penaltyId ? { id: penaltyId } : {}),
      companyId: input.companyId,
      employeeId: input.employeeId,
      title: input.title,
      penaltyType: input.penaltyType || "ADMINISTRATIVE",
      calcType: input.calcType,
      deductionDays: input.deductionDays || null,
      amount: calculatedAmount,
      targetMonth: input.targetMonth,
      targetYear: input.targetYear,
      reason: withOverrideNote(input.reason, warnings),
      status: "APPROVED",
      approvedBy: input.actorId ?? null,
      approvedAt: new Date(),
    },
    include: { Employee: true },
  });
}

export async function approvePenalty(penaltyId: string, approvedBy: string) {
  const penalty = await prisma.employeePenalty.findUnique({ where: { id: penaltyId } });
  if (!penalty) throw new Error("الجزاء غير موجود");
  if (penalty.status === "APPROVED") return penalty;
  if (penalty.status !== "PENDING") throw new Error("لا يمكن تفعيل جزاء منتهي أو ملغى");

  return prisma.employeePenalty.update({
    where: { id: penaltyId },
    data: {
      status: "APPROVED",
      approvedBy,
      approvedAt: new Date(),
    },
  });
}

export async function rejectPenalty(penaltyId: string, rejectedBy: string, reason?: string) {
  const penalty = await prisma.employeePenalty.findUnique({ where: { id: penaltyId } });
  if (!penalty) throw new Error("الجزاء غير موجود");
  if (penalty.status === "COMPLETED" || penalty.payrollItemId) {
    throw new Error("لا يمكن إلغاء جزاء تم خصمه بالفعل في مسير الرواتب");
  }
  if (penalty.status === "REJECTED") {
    throw new Error("الجزاء ملغى بالفعل");
  }

  return prisma.employeePenalty.update({
    where: { id: penaltyId },
    data: {
      status: "REJECTED",
      approvedBy: rejectedBy,
      approvedAt: new Date(),
      reason: reason ? `${penalty.reason} [ملغى: ${reason}]` : penalty.reason,
    },
  });
}

export async function getPenalties(
  companyId: string | { in: string[] } | null | undefined,
  filters: { employeeId?: string; month?: number; year?: number; status?: AdvanceStatus }
) {
  const where: Prisma.EmployeePenaltyWhereInput = companyId ? { companyId } : {};
  if (filters.employeeId) where.employeeId = filters.employeeId;
  if (filters.month) where.targetMonth = filters.month;
  if (filters.year) where.targetYear = filters.year;
  if (filters.status) where.status = filters.status;

  return prisma.employeePenalty.findMany({
    where,
    orderBy: [{ targetYear: "desc" }, { targetMonth: "desc" }, { createdAt: "desc" }],
    include: {
      Employee: {
        select: { id: true, code: true, fullName: true, fullNameAr: true, baseSalary: true },
      },
    },
  });
}
