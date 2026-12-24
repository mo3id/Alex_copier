import { withApiErrors, authFailure } from "@/lib/api-errors";
import { checkOverdraft, INSUFFICIENT_FUNDS_CONFIRM_CODE } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import type { CompanyScopedActor } from "@/lib/company-scope";
import {
  createLoan,
  approveLoan,
  disburseLoan,
  rejectLoan,
  cancelLoan,
  postponeInstallment,
  earlyPayoffInstallment,
  earlyPayoffLoan,
  getEmployeeLoanSummary,
} from "@/lib/services/hr/loan-advance-service";
import { TreasuryError } from "@/lib/treasury";
import { errorMessage } from "@/lib/prisma-errors";
import {
  readDeleteReason,
  requireDeleteReason,
  runGuardedDelete,
  writeDeleteAudit,
  guardedDeleteBlocked,
} from "@/lib/guarded-delete";
import { ruleWarningResponse } from "@/lib/services/hr/rule-warning-response";
import { Prisma } from "@/generated/prisma/client";
import { enumFilter } from "@/lib/enum-filter";
import { ADVANCE_STATUSES } from "@/lib/hr/hr-statuses";
import {
  crossCompanyResponse,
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
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    // A query that names another company is refused out loud; the list filter
    // below would otherwise narrow it to the actor's own company and the screen
    // would show company1's rows while the header said company2.
    const denied = crossCompanyResponse(actor as CompanyScopedActor, searchParams.get("companyId"));
    if (denied) return denied;
    const employeeId = searchParams.get("employeeId");
    const status = enumFilter(searchParams.get("status"), ADVANCE_STATUSES);
    const summaryOnly = searchParams.get("summaryOnly");

    const scopeCompanyId = hrCompanyListFilter(actor, searchParams.get("companyId"));

    if (employeeId && summaryOnly === "true") {
      if (scopeCompanyId) {
        const emp = await findEmployeeInCompany(employeeId, scopeCompanyId);
        if (!emp) return employeeNotInCompanyResponse();
      }
      const summary = await getEmployeeLoanSummary(employeeId);
      return NextResponse.json(summary);
    }

    const where: Prisma.EmployeeLoanWhereInput = {};
    if (scopeCompanyId) where.companyId = scopeCompanyId;
    if (employeeId) {
      if (scopeCompanyId) {
        const emp = await findEmployeeInCompany(employeeId, scopeCompanyId);
        if (!emp) return employeeNotInCompanyResponse();
      }
      where.employeeId = employeeId;
    }
    if (status) where.status = status;

    const loans = await prisma.employeeLoan.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        Employee: {
          select: {
            id: true,
            code: true,
            fullName: true,
            fullNameAr: true,
            baseSalary: true,
            Department: { select: { name: true, nameAr: true } },
          },
        },
        Installments: {
          orderBy: { installmentNo: "asc" },
        },
      },
    });

    return NextResponse.json(loans);
  } catch (error) {
    console.error("GET /api/hr/loans error:", error);
    return NextResponse.json({ error: errorMessage(error, "تعذر تحميل السلف والقروض. أعد المحاولة.") }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrPayroll", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();

    if (!body.employeeId || !body.totalAmount || !body.installmentCount || !body.startDate) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The loan belongs to the employee, so the employee's company is the
    // company it is booked in — whatever the body says.
    const employee = await findEmployeeForActor(actor, body.employeeId);
    if (!employee) return employeeNotInCompanyResponse();
    if (body.companyId && String(body.companyId) !== employee.companyId) {
      return employeeNotInCompanyResponse();
    }
    const companyId = employee.companyId;

    const loan = await createLoan(
      {
        companyId,
        employeeId: body.employeeId,
        totalAmount: parseFloat(body.totalAmount),
        installmentCount: parseInt(body.installmentCount),
        startDate: new Date(body.startDate),
        reason: body.reason || "طلب قرض موظف",
        actorId: actor.id,
        treasuryId: typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null,
        transactionDate: body.transactionDate ? new Date(body.transactionDate) : undefined,
        clientRequestId: typeof body.clientRequestId === "string" ? body.clientRequestId : null,
        force: body.force === true,
      }
    );

    return NextResponse.json(loan, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/loans error:", error);
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    const warning = ruleWarningResponse(error);
    if (warning) return warning;
    return NextResponse.json({ error: errorMessage(error, "تعذر تسجيل السلفة. أعد المحاولة.") }, { status: 400 });
  }
}

async function PATCH__raw(request: Request) {
  try {
    const actor = await requireAction("hrPayroll", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const { action, id, installmentId, loanId, reason, disbursementMethod, treasuryAccountId, treasuryId, clientRequestId } = body;

    const targetLoanId = id || loanId;
    if (targetLoanId) {
      const scoped = await scopedRecord(actor, "القرض", () => prisma.employeeLoan.findUnique({ where: { id: targetLoanId } }));
      if ("response" in scoped) return scoped.response;
    }
    if (installmentId) {
      const inst = await prisma.loanInstallment.findUnique({
        where: { id: installmentId },
        include: { Loan: true },
      });
      if (!inst) return NextResponse.json({ error: "القسط غير موجود" }, { status: 404 });
      const denied = crossCompanyResponse(actor, inst.Loan.companyId);
      if (denied) return denied;
    }

    let result;
    const repaymentOpts = {
      treasuryId: typeof (treasuryId || treasuryAccountId) === "string" ? treasuryId || treasuryAccountId : null,
      clientRequestId: typeof clientRequestId === "string" ? clientRequestId : null,
    };

    if (action === "approve") {
      if (!targetLoanId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      result = await approveLoan(targetLoanId, actor.id);
    } else if (action === "disburse") {
      if (!targetLoanId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      {
        const loanRow = await prisma.employeeLoan.findUnique({
          where: { id: targetLoanId },
          select: { totalAmount: true },
        });
        const funds = await checkOverdraft(prisma, {
          treasuryId: (treasuryId || treasuryAccountId) ?? null,
          amount: Number(loanRow?.totalAmount ?? 0),
          actorId: actor.id,
          body,
        });
        if (!funds.accepted) {
          return NextResponse.json(
            { error: funds.message, code: funds.refuse ? "INSUFFICIENT_TREASURY_BALANCE" : INSUFFICIENT_FUNDS_CONFIRM_CODE },
            { status: funds.refuse ? 400 : 409 },
          );
        }
      }
      result = await disburseLoan(targetLoanId, actor.id, disbursementMethod, treasuryId || treasuryAccountId);
    } else if (action === "cancel") {
      if (!targetLoanId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      result = await cancelLoan(targetLoanId, actor.id, reason);
    } else if (action === "reject") {
      if (!targetLoanId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      result = await rejectLoan(targetLoanId, actor.id, reason);
    } else if (action === "postponeInstallment") {
      if (!installmentId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      result = await postponeInstallment(installmentId, actor.id, reason || "تأجيل بطلب الإدارة");
    } else if (action === "earlyPayoffInstallment") {
      if (!installmentId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      result = await earlyPayoffInstallment(installmentId, actor.id, new Date(), repaymentOpts);
    } else if (action === "earlyPayoffLoan") {
      if (!targetLoanId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      result = await earlyPayoffLoan(targetLoanId, actor.id, new Date(), repaymentOpts);
    } else {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("PATCH /api/hr/loans error:", error);
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: errorMessage(error, "تعذر تعديل السلفة. أعد المحاولة.") }, { status: 400 });
  }
}

async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("hrPayroll", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (!id) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "ID_REQUIRED" }, { status: 400 });
    const reasonCheck = requireDeleteReason(readDeleteReason(request));
    if (!reasonCheck.ok) return reasonCheck.response;
    const reason = reasonCheck.reason;

    const loan = await prisma.employeeLoan.findUnique({
      where: { id },
      include: { Installments: { select: { id: true, status: true, payrollItemId: true } } },
    });
    if (!loan) return NextResponse.json({ error: "القرض غير موجود", code: "LOAN_NOT_FOUND" }, { status: 404 });

    const scoped = await scopedRecord(actor, "القرض", async () => loan);
    if ("response" in scoped) return scoped.response;

    // A loan that has been paid out or deducted is history, not a mistake: it is
    // cancelled (which reverses the payout), never erased.
    const touched = loan.Installments.some((i) => i.status === "PAID" || i.payrollItemId);
    // Only live vouchers count as history; a deleted one is already reversed
    // and cannot be the reason a live loan cannot be removed.
    const vouchers = await prisma.treasuryTransaction.count({ where: { loanId: id, isDeleted: false } });
    if (touched || vouchers > 0) {
      return guardedDeleteBlocked(
        "القرض ده اتصرف أو اتخصم منه قسط، فمش بيتمسح. استخدم «إلغاء القرض» وهو بيرجّع أثره المالي ويسيبه في السجل.",
        "LOAN_HAS_HISTORY",
      );
    }

    await runGuardedDelete(prisma, async (tx) => {
      await tx.loanInstallment.deleteMany({ where: { loanId: id } });
      await tx.employeeLoan.delete({ where: { id } });
      await writeDeleteAudit(tx, {
        userId: actor.id,
        action: "DELETE_LOAN",
        entityType: "EmployeeLoan",
        entityId: id,
        reason,
      });
    });

    return NextResponse.json({ ok: true, deleted: true });
  } catch (error) {
    console.error("DELETE /api/hr/loans error:", error);
    return NextResponse.json({ error: errorMessage(error, "تعذر حذف السلفة. أعد المحاولة.") }, { status: 400 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
