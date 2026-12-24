import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import type { CompanyScopedActor } from "@/lib/company-scope";
import { notifyLeaveRequested, notifyLeaveReviewed } from "@/lib/hr/hr-notifications";
import { Prisma } from "@/generated/prisma/client";
import { enumFilter } from "@/lib/enum-filter";
import { LEAVE_STATUSES } from "@/lib/hr/hr-statuses";
import { hasSufficientBalance } from "@/lib/hr/leave-engine";
import {
  crossCompanyResponse,
  employeeNotInCompanyResponse,
  findEmployeeForActor,
  hrCompanyListFilter,
} from "@/lib/services/hr/company-scope";

export const dynamic = "force-dynamic";

/** Which balance an approved leave draws on, and what to call it in Arabic. */
const LEAVE_BALANCE_BY_CATEGORY: Record<
  string,
  { field: "annualLeaveBalance" | "sickLeaveBalance" | "emergencyLeaveBalance"; label: string }
> = {
  ANNUAL: { field: "annualLeaveBalance", label: "السنوية" },
  SICK: { field: "sickLeaveBalance", label: "المرضية" },
  EMERGENCY: { field: "emergencyLeaveBalance", label: "الطارئة" },
};

/** «يوم واحد», «يومان», «5 أيام» — a day count the way Arabic reads it. */
function daysLabel(days: number): string {
  if (days === 1) return "يوم واحد";
  if (days === 2) return "يومان";
  const rounded = Math.round(days * 100) / 100;
  if (Number.isInteger(rounded) && rounded >= 3 && rounded <= 10) return `${rounded} أيام`;
  return `${rounded} يوماً`;
}

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrLeaves");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    // A query that names another company is refused out loud; the list filter
    // below would otherwise narrow it to the actor's own company and the screen
    // would show company1's rows while the header said company2.
    const denied = crossCompanyResponse(actor as CompanyScopedActor, searchParams.get("companyId"));
    if (denied) return denied;
    const employeeId = searchParams.get("employeeId");
    const status = enumFilter(searchParams.get("status"), LEAVE_STATUSES);

    const where: Prisma.LeaveRequestWhereInput = {};
    const scopeCompanyId = hrCompanyListFilter(actor, searchParams.get("companyId"));
    if (scopeCompanyId) where.Employee = { companyId: scopeCompanyId };
    if (employeeId) where.employeeId = employeeId;
    if (status) where.status = status;

    const leaves = await prisma.leaveRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        Employee: {
          select: {
            id: true,
            fullName: true,
            fullNameAr: true,
            code: true,
            companyId: true,
            userId: true,
            annualLeaveBalance: true,
          },
        },
      },
    });

    return NextResponse.json(leaves);
  } catch (error) {
    console.error("GET /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrLeaves", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const { employeeId, category, startDate: startStr, endDate: endStr, reason } = body;

    if (!employeeId || !startStr || !endStr) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The employee must be one the actor may act for.
    const employee = await findEmployeeForActor(actor, employeeId);
    if (!employee) return employeeNotInCompanyResponse();

    const startDate = new Date(startStr);
    const endDate = new Date(endStr);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      return NextResponse.json({ error: "تاريخ بداية أو نهاية الإجازة غير صالح" }, { status: 400 });
    }
    const diffTime = Math.abs(endDate.getTime() - startDate.getTime());
    const daysCount = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

    // Check overlap
    const existing = await prisma.leaveRequest.findFirst({
      where: {
        employeeId,
        status: { in: ["PENDING", "APPROVED"] },
        OR: [
          { startDate: { lte: endDate }, endDate: { gte: startDate } },
        ],
      },
    });

    if (existing) {
      return NextResponse.json({ error: "يوجد طلب إجازة متداخل مع هذه الفترة" }, { status: 400 });
    }

    const leaveRequest = await prisma.leaveRequest.create({
      data: {
        employeeId,
        category: category || "ANNUAL",
        startDate,
        endDate,
        daysCount,
        reason: reason || "",
        status: "PENDING",
      },
      include: {
        Employee: { select: { id: true, fullName: true, fullNameAr: true, userId: true } },
      },
    });

    notifyLeaveRequested({
      employeeId: leaveRequest.employeeId,
      employeeName: leaveRequest.Employee.fullNameAr || leaveRequest.Employee.fullName,
      leaveType: category || "ANNUAL",
      startDate: startDate.toISOString().slice(0, 10),
      endDate: endDate.toISOString().slice(0, 10),
      totalDays: daysCount,
      actorId: actor.id,
    }).catch(() => {});

    return NextResponse.json(leaveRequest, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

async function PATCH__raw(request: Request) {
  try {
    const actor = await requireAction("hrLeaves", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const { id, action, rejectReason } = body;

    if (!id || !["approve", "reject"].includes(action)) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const leaveRequest = await prisma.leaveRequest.findUnique({
      where: { id },
      include: {
        Employee: {
          select: {
            id: true,
            userId: true,
            fullName: true,
            fullNameAr: true,
            companyId: true,
            annualLeaveBalance: true,
            sickLeaveBalance: true,
            emergencyLeaveBalance: true,
          },
        },
      },
    });

    if (!leaveRequest || leaveRequest.status !== "PENDING") {
      return NextResponse.json({ error: "طلب الإجازة غير موجود أو تمت مراجعته بالفعل" }, { status: 400 });
    }

    // The leave belongs to an employee of another company — refuse it.
    const denied = crossCompanyResponse(actor, leaveRequest.Employee.companyId);
    if (denied) return denied;

    const approved = action === "approve";

    // Approving more days than the employee has left used to decrement the
    // balance into a negative number with no warning. The engine that answers
    // "is there enough balance" already existed and was never called, so this
    // asks it first and refuses the approval as a whole.
    if (approved) {
      const drawn = LEAVE_BALANCE_BY_CATEGORY[leaveRequest.category];
      if (drawn) {
        const remaining = Number(leaveRequest.Employee[drawn.field] ?? 0);
        const requestedDays = Number(leaveRequest.daysCount);
        const balance = { opening: remaining, used: 0, pending: 0, adjustment: 0 };
        const check = hasSufficientBalance(balance, requestedDays);
        if (!check.sufficient) {
          return NextResponse.json(
            {
              error: `رصيد الإجازات ${drawn.label} المتبقي ${daysLabel(check.remaining)} والطلب ${daysLabel(requestedDays)} — النقص ${daysLabel(check.shortage)}.`, code: "INSUFFICIENT_LEAVE_BALANCE",
              remaining: check.remaining,
              requested: requestedDays,
              shortage: check.shortage,
            },
            { status: 409 },
          );
        }
      }
    }

    const updated = await prisma.leaveRequest.update({
      where: { id },
      data: {
        status: approved ? "APPROVED" : "REJECTED",
        approvedBy: actor.id,
        approvedAt: new Date(),
        rejectReason: approved ? null : (rejectReason || null),
      },
    });

    // Update Employee leave balance if approved
    if (approved) {
      if (leaveRequest.category === "ANNUAL") {
        await prisma.employee.update({
          where: { id: leaveRequest.employeeId },
          data: { annualLeaveBalance: { decrement: leaveRequest.daysCount } },
        });
      } else if (leaveRequest.category === "SICK") {
        await prisma.employee.update({
          where: { id: leaveRequest.employeeId },
          data: { sickLeaveBalance: { decrement: leaveRequest.daysCount } },
        });
      } else if (leaveRequest.category === "EMERGENCY") {
        await prisma.employee.update({
          where: { id: leaveRequest.employeeId },
          data: { emergencyLeaveBalance: { decrement: leaveRequest.daysCount } },
        });
      }
    }

    if (leaveRequest.Employee.userId) {
      notifyLeaveReviewed({
        employeeUserId: leaveRequest.Employee.userId,
        employeeName: leaveRequest.Employee.fullNameAr || leaveRequest.Employee.fullName,
        approved,
        leaveType: leaveRequest.category,
        reviewerId: actor.id,
      }).catch(() => {});
    }

    await prisma.approvalLog.create({
      data: {
        userId: actor.id,
        action: approved ? "APPROVE_LEAVE" : "REJECT_LEAVE",
        entityType: "LeaveRequest",
        entityId: id,
        notes: rejectReason || null,
      },
    });

    return NextResponse.json(updated);
  } catch (error) {
    console.error("PATCH /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("hrLeaves", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await request.json();
    if (typeof id !== "string" || !id) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }
    const leave = await prisma.leaveRequest.findUnique({
      where: { id },
      include: { Employee: { select: { companyId: true } } },
    });
    if (!leave) {
      return NextResponse.json({ error: "طلب الإجازة غير موجود" }, { status: 404 });
    }
    // A rejected or cancelled request never touched a balance, so removing it
    // is a plain delete. Pending and approved requests keep their own paths
    // below, because an approved leave has to give its days back.
    if (leave.status === "REJECTED" || leave.status === "CANCELLED") {
      const denied = crossCompanyResponse(actor, leave.Employee.companyId);
      if (denied) return denied;
      await prisma.leaveRequest.delete({ where: { id } });
      return NextResponse.json({ message: "تم حذف الطلب" });
    }
    if (leave.status !== "PENDING" && leave.status !== "APPROVED") {
      return NextResponse.json(
        { error: "يمكن حذف الطلبات المعلّقة أو إلغاء الإجازات المقبولة فقط" },
        { status: 409 },
      );
    }
    const denied = crossCompanyResponse(actor, leave.Employee.companyId);
    if (denied) return denied;

    if (leave.status === "APPROVED") {
      // Reverse an approved leave: give the days back to the balance it was taken from.
      const balanceField =
        leave.category === "ANNUAL"
          ? "annualLeaveBalance"
          : leave.category === "SICK"
            ? "sickLeaveBalance"
            : leave.category === "EMERGENCY"
              ? "emergencyLeaveBalance"
              : null;
      await auditTransaction(async (tx) => {
        if (balanceField) {
          await tx.employee.update({
            where: { id: leave.employeeId },
            data: { [balanceField]: { increment: leave.daysCount } },
          });
        }
        await tx.leaveRequest.delete({ where: { id } });
        await tx.approvalLog.create({
          data: {
            userId: actor.id,
            action: "REVERSE_LEAVE",
            entityType: "LeaveRequest",
            entityId: id,
            notes: `إلغاء إجازة مقبولة وإرجاع ${leave.daysCount} يوم للرصيد`,
          },
        });
      });
    } else {
      await prisma.leaveRequest.delete({ where: { id } });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
