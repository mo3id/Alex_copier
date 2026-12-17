import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  createBonus,
  approveBonus,
  rejectBonus,
  getBonuses,
} from "@/lib/services/hr/bonus-penalty-service";
import { errorMessage } from "@/lib/prisma-errors";
import {
  readDeleteReason,
  requireDeleteReason,
  runGuardedDelete,
  writeDeleteAudit,
  guardedDeleteBlocked,
} from "@/lib/guarded-delete";
import { ruleWarningResponse } from "@/lib/services/hr/rule-warning-response";
import { enumFilter } from "@/lib/enum-filter";
import { ADVANCE_STATUSES } from "@/lib/hr/hr-statuses";
import {
  employeeNotInCompanyResponse,
  findEmployeeForActor,
  findEmployeeInCompany,
  hrCompanyListFilter,
  scopedRecord,
} from "@/lib/services/hr/company-scope";

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrPayroll");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const { searchParams } = new URL(request.url);
    const companyId = hrCompanyListFilter(actor, searchParams.get("companyId"));

    const employeeId = searchParams.get("employeeId") || undefined;
    if (employeeId && companyId) {
      const emp = await findEmployeeInCompany(employeeId, companyId);
      if (!emp) return employeeNotInCompanyResponse();
    }
    const status = enumFilter(searchParams.get("status"), ADVANCE_STATUSES);
    const month = searchParams.get("month") ? parseInt(searchParams.get("month")!) : undefined;
    const year = searchParams.get("year") ? parseInt(searchParams.get("year")!) : undefined;

    const bonuses = await getBonuses(companyId, { employeeId, status, month, year });
    return NextResponse.json(bonuses);
  } catch (error) {
    console.error("GET /api/hr/bonuses error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to fetch bonuses") }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrPayroll", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const body = await request.json();

    if (!body.employeeId || !body.title || !body.targetMonth || !body.targetYear) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The bonus belongs to the employee, so the employee's company is the
    // company it is booked in — whatever the body says.
    const employee = await findEmployeeForActor(actor, body.employeeId);
    if (!employee) return employeeNotInCompanyResponse();
    if (body.companyId && String(body.companyId) !== employee.companyId) {
      return employeeNotInCompanyResponse();
    }
    const companyId = employee.companyId;

    const bonus = await createBonus(
      {
        companyId,
        employeeId: body.employeeId,
        title: body.title,
        bonusType: body.bonusType,
        calcType: body.calcType || "FIXED_AMOUNT",
        percentage: body.percentage ? parseFloat(body.percentage) : undefined,
        amount: body.amount ? parseFloat(body.amount) : undefined,
        targetMonth: parseInt(body.targetMonth),
        targetYear: parseInt(body.targetYear),
        reason: body.reason,
        actorId: actor.id,
        clientRequestId: typeof body.clientRequestId === "string" ? body.clientRequestId : null,
        force: body.force === true,
      }
    );

    return NextResponse.json(bonus, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/bonuses error:", error);
    const warning = ruleWarningResponse(error);
    if (warning) return warning;
    return NextResponse.json({ error: errorMessage(error, "Failed to create bonus") }, { status: 400 });
  }
}

async function PATCH__raw(request: Request) {
  try {
    const actor = await requireAction("hrPayroll", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const body = await request.json();
    const { id, action, reason } = body;

    if (!id || !action) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });

    const scoped = await scopedRecord(actor, "الحافز", () => prisma.employeeBonus.findUnique({ where: { id } }));
    if ("response" in scoped) return scoped.response;

    let result;
    if (action === "approve") {
      result = await approveBonus(id, actor.id);
    } else if (action === "reject" || action === "cancel") {
      result = await rejectBonus(id, actor.id, reason);
    } else {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("PATCH /api/hr/bonuses error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to update bonus") }, { status: 400 });
  }
}

async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("hrPayroll", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "ID_REQUIRED" }, { status: 400 });
    const reasonCheck = requireDeleteReason(readDeleteReason(request));
    if (!reasonCheck.ok) return reasonCheck.response;
    const reason = reasonCheck.reason;

    const bonus = await prisma.employeeBonus.findUnique({
      where: { id },
      select: { id: true, status: true, payrollItemId: true, employeeId: true, companyId: true, amount: true },
    });
    if (!bonus) return NextResponse.json({ error: "الحافز غير موجود", code: "BONUS_NOT_FOUND" }, { status: 404 });

    const scoped = await scopedRecord(actor, "الحافز", async () => bonus);
    if ("response" in scoped) return scoped.response;

    // A bonus already pulled into a payroll run is part of a payslip; it has to
    // be taken out of that run first, not deleted from underneath it.
    if (bonus.payrollItemId) {
      return guardedDeleteBlocked(
        "الحافز ده داخل في كشف رواتب. الغِ الكشف أو شيل الحافز منه الأول، وبعدين احذفه.",
        "BONUS_IN_PAYROLL",
      );
    }

    await runGuardedDelete(prisma, async (tx) => {
      await tx.employeeBonus.delete({ where: { id } });
      await writeDeleteAudit(tx, {
        userId: actor.id,
        action: "DELETE_BONUS",
        entityType: "EmployeeBonus",
        entityId: id,
        reason,
      });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (error) {
    console.error("DELETE /api/hr/bonuses error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to delete bonus") }, { status: 400 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
