import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  createPenalty,
  approvePenalty,
  rejectPenalty,
  getPenalties,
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

    const penalties = await getPenalties(companyId, { employeeId, status, month, year });
    return NextResponse.json(penalties);
  } catch (error) {
    console.error("GET /api/hr/penalties error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to fetch penalties") }, { status: 500 });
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

    if (!body.employeeId || !body.title || !body.targetMonth || !body.targetYear || !body.reason) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The penalty belongs to the employee, so the employee's company is the
    // company it is booked in — whatever the body says.
    const employee = await findEmployeeForActor(actor, body.employeeId);
    if (!employee) return employeeNotInCompanyResponse();
    if (body.companyId && String(body.companyId) !== employee.companyId) {
      return employeeNotInCompanyResponse();
    }
    const companyId = employee.companyId;

    const penalty = await createPenalty(
      {
        companyId,
        employeeId: body.employeeId,
        title: body.title,
        penaltyType: body.penaltyType,
        calcType: body.calcType || "FIXED_AMOUNT",
        deductionDays: body.deductionDays ? parseFloat(body.deductionDays) : undefined,
        amount: body.amount ? parseFloat(body.amount) : undefined,
        targetMonth: parseInt(body.targetMonth),
        targetYear: parseInt(body.targetYear),
        reason: body.reason,
        actorId: actor.id,
        clientRequestId: typeof body.clientRequestId === "string" ? body.clientRequestId : null,
        force: body.force === true,
      }
    );

    return NextResponse.json(penalty, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/penalties error:", error);
    const warning = ruleWarningResponse(error);
    if (warning) return warning;
    return NextResponse.json({ error: errorMessage(error, "Failed to create penalty") }, { status: 400 });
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

    const scoped = await scopedRecord(actor, "الجزاء", () => prisma.employeePenalty.findUnique({ where: { id } }));
    if ("response" in scoped) return scoped.response;

    let result;
    if (action === "approve") {
      result = await approvePenalty(id, actor.id);
    } else if (action === "reject" || action === "cancel") {
      result = await rejectPenalty(id, actor.id, reason);
    } else {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("PATCH /api/hr/penalties error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to update penalty") }, { status: 400 });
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

    const penalty = await prisma.employeePenalty.findUnique({
      where: { id },
      select: { id: true, status: true, payrollItemId: true, companyId: true },
    });
    if (!penalty) return NextResponse.json({ error: "الجزاء غير موجود", code: "PENALTY_NOT_FOUND" }, { status: 404 });

    const scoped = await scopedRecord(actor, "الجزاء", async () => penalty);
    if ("response" in scoped) return scoped.response;

    if (penalty.payrollItemId) {
      return guardedDeleteBlocked(
        "الجزاء ده داخل في كشف رواتب. الغِ الكشف أو شيل الجزاء منه الأول، وبعدين احذفه.",
        "PENALTY_IN_PAYROLL",
      );
    }

    await runGuardedDelete(prisma, async (tx) => {
      await tx.employeePenalty.delete({ where: { id } });
      await writeDeleteAudit(tx, {
        userId: actor.id,
        action: "DELETE_PENALTY",
        entityType: "EmployeePenalty",
        entityId: id,
        reason,
      });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (error) {
    console.error("DELETE /api/hr/penalties error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to delete penalty") }, { status: 400 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
