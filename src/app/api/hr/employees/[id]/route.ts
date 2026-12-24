import { withApiErrors, authFailure, deleteFailureResponse } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { employeeCrossCompanyResponse } from "@/lib/services/hr/company-scope";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";
import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";
import {
  readDeleteReason,
  requireDeleteReason,
  runGuardedDelete,
  writeDeleteAudit,
} from "@/lib/guarded-delete";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePageAccess("hrEmployees");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;

    const employee = await prisma.employee.findUnique({
      where: { id },
      include: {
        JobTitle: { select: { id: true, title: true, titleAr: true } },
        Shift: { select: { id: true, name: true, startTime: true, endTime: true } },
        User: { select: { id: true, phone: true, name: true, role: true } },
        SalaryHistory: { orderBy: { createdAt: "desc" } },
        SalaryComponents: { include: { SalaryComponent: true } },
        TraineeInfo: true,
      },
    });

    if (!employee) {
      return NextResponse.json({ error: "الموظف غير موجود" }, { status: 404 });
    }

    const denied = employeeCrossCompanyResponse(actor, employee.companyId);
    if (denied) return denied;

    return NextResponse.json(employee);
  } catch (error) {
    console.error("GET /api/hr/employees/[id] error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("hrEmployees", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();
    // Moving an employee into another company is a write into that company, not
    // only into the one the employee left: refuse before any lookup.
    const companyDenied = crossCompanyResponse(
      actor as CompanyScopedActor,
      typeof body.companyId === "string" ? body.companyId : null,
    );
    if (companyDenied) return companyDenied;
    // One phone rule for the whole app: an Egyptian mobile, stored locally.
    const phoneCheck = checkEgyptPhone(body.phone);
    if (!phoneCheck.ok) {
      return NextResponse.json(
        { error: phoneCheck.error, code: "INVALID_PHONE", fieldErrors: { phone: phoneCheck.error } },
        { status: 400 },
      );
    }
    if (typeof body.email === "string" && body.email.trim() && !isValidEmail(body.email)) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.", code: "INVALID_EMAIL", fieldErrors: { email: "بريد إلكتروني غير صالح" } },
        { status: 400 },
      );
    }

    const existing = await prisma.employee.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "الموظف غير موجود" }, { status: 404 });
    }

    const denied = employeeCrossCompanyResponse(actor, existing.companyId);
    if (denied) return denied;

    // A delete that only fails at the database gives the screen a generic
    // "could not delete" and leaves the person stuck. Name what holds the
    // employee and the way through, before anything is attempted.
    const [payrollItems, advances, loans, bonuses, penalties] = await Promise.all([
      prisma.payrollItem.count({ where: { employeeId: id } }),
      prisma.employeeAdvance.count({ where: { employeeId: id } }),
      prisma.employeeLoan.count({ where: { employeeId: id } }),
      prisma.employeeBonus.count({ where: { employeeId: id } }),
      prisma.employeePenalty.count({ where: { employeeId: id } }),
    ]);
    const blockers: { key: string; label: string; count: number }[] = [
      { key: "payrollItems", label: "بنود رواتب", count: payrollItems },
      { key: "advances", label: "سلف", count: advances },
      { key: "loans", label: "قروض", count: loans },
      { key: "bonuses", label: "حوافز", count: bonuses },
      { key: "penalties", label: "جزاءات", count: penalties },
    ].filter((b) => b.count > 0);
    if (blockers.length > 0) {
      const details = blockers.map((b) => `${b.label} ${b.count}`).join("، ");
      return NextResponse.json(
        {
          error: `لا يمكن حذف الموظف ${existing.fullName} لأن له ${details}. الغِ كشف الرواتب أو اعكسه، أو شيل السلفة/الحافز/الجزاء من الكشف الأول — أو غيّر حالة الموظف إلى «منتهي» بدل حذفه، وسجله يفضل في التقارير.`,
          code: "EMPLOYEE_HAS_HISTORY",
          blockers,
        },
        { status: 409 },
      );
    }

    let companyId = existing.companyId;
    if (body.companyId !== undefined) {
      const requestedCompanyId = String(body.companyId ?? "").trim();
      if (!requestedCompanyId) {
        return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
      }
      if (requestedCompanyId !== existing.companyId) {
        const targetCompany = await prisma.company.findUnique({
          where: { id: requestedCompanyId },
          select: { id: true },
        });
        if (!targetCompany) {
          return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
        }
      }
      companyId = requestedCompanyId;
    }

    const nullable = (v: unknown, fallback: string | null | undefined) =>
      v === undefined ? fallback : v === "" || v === null ? null : String(v);

    const parsedSalary =
      body.baseSalary !== undefined ? parseFloat(String(body.baseSalary)) : existing.baseSalary;
    const newBaseSalary = Number.isFinite(parsedSalary) ? parsedSalary : existing.baseSalary;

    // "not-a-date" used to travel all the way to Prisma as an Invalid Date and
    // come back as a generic 500 that named no field.
    let hireDate = existing.hireDate;
    if (body.hireDate !== undefined && body.hireDate !== null && String(body.hireDate).trim() !== "") {
      const parsed = new Date(String(body.hireDate));
      if (Number.isNaN(parsed.getTime())) {
        return NextResponse.json(
          { error: "تاريخ التعيين غير صالح — اكتب التاريخ بالشكل YYYY-MM-DD.", code: "INVALID_HIRE_DATE", field: "hireDate" },
          { status: 400 },
        );
      }
      hireDate = parsed;
    }

    const updated = await prisma.employee.update({
      where: { id },
      data: {
        fullName: body.fullName ?? existing.fullName,
        fullNameAr: nullable(body.fullNameAr, existing.fullNameAr),
        hireDate,
        nationalId: nullable(body.nationalId, existing.nationalId),
        phone: body.phone === undefined ? existing.phone : phoneCheck.value || null,
        email: nullable(body.email, existing.email),
        employmentType: body.employmentType ?? existing.employmentType,
        status: body.status ?? existing.status,
        baseSalary: newBaseSalary,
        jobTitleId: nullable(body.jobTitleId, existing.jobTitleId),
        shiftId: nullable(body.shiftId, existing.shiftId),
        userId: nullable(body.userId, existing.userId),
        engineerId: nullable(body.engineerId, existing.engineerId),
        notes: nullable(body.notes, existing.notes),
        companyId,
        annualLeaveBalance: body.annualLeaveBalance !== undefined ? parseFloat(body.annualLeaveBalance) : existing.annualLeaveBalance,
        sickLeaveBalance: body.sickLeaveBalance !== undefined ? parseFloat(body.sickLeaveBalance) : existing.sickLeaveBalance,
        emergencyLeaveBalance: body.emergencyLeaveBalance !== undefined ? parseFloat(body.emergencyLeaveBalance) : existing.emergencyLeaveBalance,
      },
      include: {
        JobTitle: { select: { id: true, title: true, titleAr: true } },
        Shift: { select: { id: true, name: true } },
      },
    });

    const logNote =
      companyId !== existing.companyId
        ? `Updated employee ${updated.fullName} (${updated.code}) and moved company`
        : `Updated employee ${updated.fullName} (${updated.code})`;

    await Promise.all([
      newBaseSalary !== existing.baseSalary
        ? prisma.employeeSalaryHistory.create({
            data: {
              employeeId: id,
              oldBaseSalary: existing.baseSalary,
              newBaseSalary,
              effectiveDate: new Date(),
              reason: body.salaryChangeReason || "تعديل الراتب الأساسي",
              changedBy: actor.id,
            },
          })
        : Promise.resolve(),
      prisma.approvalLog.create({
        data: {
          userId: actor.id,
          action: "UPDATE",
          entityType: "Employee",
          entityId: id,
          notes: logNote,
        },
      }),
    ]);

    return NextResponse.json(updated);
  } catch (error) {
    console.error("PUT /api/hr/employees/[id] error:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("hrEmployees", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reasonCheck = requireDeleteReason(readDeleteReason(request, body));
    if (!reasonCheck.ok) return reasonCheck.response;
    const reason = reasonCheck.reason;

    const existing = await prisma.employee.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "الموظف غير موجود" }, { status: 404 });
    }

    const denied = employeeCrossCompanyResponse(actor, existing.companyId);
    if (denied) return denied;

    await runGuardedDelete(prisma, async (tx) => {
      await tx.employee.delete({ where: { id } });
      await writeDeleteAudit(tx, {
        userId: actor.id,
        action: "DELETE_EMPLOYEE",
        entityType: "Employee",
        entityId: id,
        reason,
        details: `${existing.fullName} (${existing.code})`,
      });
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    return deleteFailureResponse(error);
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
