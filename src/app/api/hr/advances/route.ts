import { withApiErrors } from "@/lib/api-errors";
import { checkOverdraft, INSUFFICIENT_FUNDS_CONFIRM_CODE } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  requestAdvance,
  approveAdvance,
  disburseAdvance,
  rejectAdvance,
  cancelAdvance,
  repayAdvance,
  updateAdvance,
  deleteAdvance,
} from "@/lib/services/hr/loan-advance-service";
import { TreasuryError } from "@/lib/treasury";
import { errorMessage } from "@/lib/prisma-errors";
import { ruleWarningResponse } from "@/lib/services/hr/rule-warning-response";
import { Prisma } from "@/generated/prisma/client";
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
    const employeeId = searchParams.get("employeeId");
    const status = enumFilter(searchParams.get("status"), ADVANCE_STATUSES);
    const month = searchParams.get("month");
    const year = searchParams.get("year");

    const scopeCompanyId = hrCompanyListFilter(actor, searchParams.get("companyId"));
    const where: Prisma.EmployeeAdvanceWhereInput = {};
    if (scopeCompanyId) where.companyId = scopeCompanyId;
    if (employeeId) {
      if (scopeCompanyId) {
        const emp = await findEmployeeInCompany(employeeId, scopeCompanyId);
        if (!emp) return employeeNotInCompanyResponse();
      }
      where.employeeId = employeeId;
    }
    if (status) where.status = status;
    if (month) where.deductMonth = parseInt(month);
    if (year) where.deductYear = parseInt(year);

    const advances = await prisma.employeeAdvance.findMany({
      where,
      orderBy: [{ deductYear: "desc" }, { deductMonth: "desc" }, { createdAt: "desc" }],
      include: {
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
          orderBy: { createdAt: "desc" },
        },
      },
    });

    return NextResponse.json(advances);
  } catch (error) {
    console.error("GET /api/hr/advances error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to fetch advances") }, { status: 500 });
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

    const amount = Number(body.amount);
    const deductMonth = Number(body.deductMonth);
    const deductYear = Number(body.deductYear);
    if (!body.employeeId) {
      return NextResponse.json({ error: "يرجى اختيار الموظف", code: "EMPLOYEE_REQUIRED" }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "يرجى إدخال مبلغ سلفة صحيح أكبر من صفر", code: "INVALID_AMOUNT" }, { status: 400 });
    }
    if (!Number.isInteger(deductMonth) || deductMonth < 1 || deductMonth > 12 || !Number.isInteger(deductYear) || deductYear < 2000 || deductYear > 2100) {
      return NextResponse.json({ error: "شهر أو سنة الخصم غير صحيحة", code: "INVALID_PERIOD" }, { status: 400 });
    }

    // The advance belongs to the employee, so the employee's company is the
    // company it is booked in — whatever the body says.
    const employee = await findEmployeeForActor(actor, body.employeeId);
    if (!employee) return employeeNotInCompanyResponse();
    if (body.companyId && String(body.companyId) !== employee.companyId) {
      return employeeNotInCompanyResponse();
    }
    const companyId = employee.companyId;

    // An advance is money out of a treasury like any other payment.
    const funds = await checkOverdraft(prisma, {
      treasuryId: typeof body.treasuryId === "string" ? body.treasuryId : null,
      amount: Number(body.amount),
      actorId: actor.id,
      body,
    });
    if (!funds.accepted) {
      return NextResponse.json({ error: funds.message, code: INSUFFICIENT_FUNDS_CONFIRM_CODE }, { status: 409 });
    }

    const advance = await requestAdvance({
      companyId,
      employeeId: body.employeeId,
      amount,
      deductMonth,
      deductYear,
      reason: String(body.reason ?? "").trim() || "طلب سلفة موظف",
      actorId: actor.id,
      treasuryId: typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null,
      requestDate: body.requestDate ? new Date(body.requestDate) : undefined,
      clientRequestId: typeof body.clientRequestId === "string" ? body.clientRequestId : null,
      force: body.force === true,
    });

    return NextResponse.json(advance, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/advances error:", error);
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const warning = ruleWarningResponse(error);
    if (warning) return warning;
    return NextResponse.json({ error: errorMessage(error, "Failed to request advance") }, { status: 400 });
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
    const { id, action, reason, notes, disbursementMethod, treasuryAccountId, treasuryId, clientRequestId } = body;

    if (!id || !action) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const scoped = await scopedRecord(actor, "السلفة", () =>
      prisma.employeeAdvance.findUnique({ where: { id } })
    );
    if ("response" in scoped) return scoped.response;

    let result;
    if (action === "approve") {
      result = await approveAdvance(id, actor.id);
    } else if (action === "disburse") {
      const scopedAdvance = await prisma.employeeAdvance.findUnique({
        where: { id },
        select: { amount: true },
      });
      const funds = await checkOverdraft(prisma, {
        treasuryId: (treasuryId || treasuryAccountId) ?? null,
        amount: Number(scopedAdvance?.amount ?? 0),
        actorId: actor.id,
        body,
      });
      if (!funds.accepted) {
        return NextResponse.json(
          { error: funds.message, code: funds.refuse ? "INSUFFICIENT_TREASURY_BALANCE" : INSUFFICIENT_FUNDS_CONFIRM_CODE },
          { status: funds.refuse ? 400 : 409 },
        );
      }
      result = await disburseAdvance(id, actor.id, disbursementMethod, treasuryId || treasuryAccountId);
    } else if (action === "cancel") {
      result = await cancelAdvance(id, actor.id, reason);
    } else if (action === "reject") {
      result = await rejectAdvance(id, actor.id, reason);
    } else if (action === "repay" || action === "earlyPayoff") {
      result = await repayAdvance(id, actor.id, reason || notes, {
        treasuryId: typeof (treasuryId || treasuryAccountId) === "string" ? treasuryId || treasuryAccountId : null,
        clientRequestId: typeof clientRequestId === "string" ? clientRequestId : null,
      });
    } else {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("PATCH /api/hr/advances error:", error);
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: errorMessage(error, "Failed to update advance") }, { status: 400 });
  }
}

async function PUT__raw(request: Request) {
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
    const {
      id,
      employeeId,
      treasuryId,
      amount,
      reason,
      deductMonth,
      deductYear,
      requestDate,
      force,
    } = body;
    if (!id) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });

    const scoped = await scopedRecord(actor, "السلفة", () =>
      prisma.employeeAdvance.findUnique({ where: { id }, select: { id: true, companyId: true } }),
    );
    if ("response" in scoped) return scoped.response;

    if (employeeId) {
      const emp = await findEmployeeForActor(actor, String(employeeId));
      if (!emp || emp.companyId !== scoped.record.companyId) {
        return employeeNotInCompanyResponse();
      }
    }

    const result = await updateAdvance(id, actor.id, {
      employeeId: employeeId ? String(employeeId) : undefined,
      treasuryId: treasuryId !== undefined ? (typeof treasuryId === "string" && treasuryId ? treasuryId : null) : undefined,
      amount: amount !== undefined ? Number(amount) : undefined,
      reason: reason !== undefined ? String(reason) : undefined,
      deductMonth: deductMonth !== undefined ? Number(deductMonth) : undefined,
      deductYear: deductYear !== undefined ? Number(deductYear) : undefined,
      requestDate: requestDate ? new Date(requestDate) : undefined,
      force: force === true,
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("PUT /api/hr/advances error:", error);
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const warning = ruleWarningResponse(error);
    if (warning) return warning;
    return NextResponse.json({ error: errorMessage(error, "Failed to update advance") }, { status: 400 });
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
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });

    const scoped = await scopedRecord(actor, "السلفة", () =>
      prisma.employeeAdvance.findUnique({ where: { id }, select: { id: true, companyId: true } }),
    );
    if ("response" in scoped) return scoped.response;

    const result = await deleteAdvance(id, actor.id);
    return NextResponse.json(result);
  } catch (error) {
    console.error("DELETE /api/hr/advances error:", error);
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: errorMessage(error, "Failed to delete advance") }, { status: 400 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
