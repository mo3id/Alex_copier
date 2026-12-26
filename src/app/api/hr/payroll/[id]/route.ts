import { deletePayrollRunJournal } from "@/lib/hr-payroll-journal";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/services/hr/company-scope";
import { errorMessage } from "@/lib/prisma-errors";
import { cancelPayrollRun, PayrollRefusal } from "@/lib/services/hr/payroll-service";
import { scopedRecord } from "@/lib/services/hr/company-scope";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePageAccess("hrPayroll");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;

    const scoped = await scopedRecord(actor, "كشف الرواتب", () =>
      prisma.payrollRun.findUnique({ where: { id }, select: { id: true, companyId: true } }),
    );
    if ("response" in scoped) return scoped.response;

    const run = await prisma.payrollRun.findUnique({
      where: { id },
      include: {
        Period: true,
        // The printed sheet carries the company's own identity, so the
        // record travels with the run instead of a second lookup that a
        // payroll-only user may not be allowed to make.
        Company: {
          select: {
            id: true, name: true, nameAr: true,
            address: true, phone: true, email: true, taxNumber: true, tradeRegister: true,
          },
        },
        Items: {
          include: {
            Employee: {
              select: {
                id: true,
                code: true,
                fullName: true,
                fullNameAr: true,
                baseSalary: true,
                Department: { select: { name: true, nameAr: true } },
                JobTitle: { select: { title: true, titleAr: true } },
              },
            },
            Components: true,
          },
          orderBy: [{ Employee: { code: "asc" } }],
        },
      },
    });

    if (!run) {
      return NextResponse.json({ error: "كشف الرواتب غير موجود" }, { status: 404 });
    }

    // Compute remaining advance/loan balance AFTER this month and next-month scheduled advance.
    const employeeIds = run.Items.map((i) => i.employeeId);
    const nextMonth = run.Period.month === 12 ? 1 : run.Period.month + 1;
    const nextYear = run.Period.month === 12 ? run.Period.year + 1 : run.Period.year;
    const [pendingInstallments, pendingAdvSchedules, nextMonthAdvSchedules] = employeeIds.length
      ? await Promise.all([
          prisma.loanInstallment.findMany({
            where: {
              status: "PENDING_PAY",
              Loan: { companyId: run.companyId, employeeId: { in: employeeIds } },
            },
            select: { amount: true, Loan: { select: { employeeId: true } } },
          }),
          prisma.employeeAdvanceSchedule.findMany({
            where: {
              companyId: run.companyId,
              employeeId: { in: employeeIds },
              status: "PENDING",
            },
            select: { amount: true, employeeId: true, month: true, year: true },
          }),
          prisma.employeeAdvanceSchedule.findMany({
            where: {
              companyId: run.companyId,
              employeeId: { in: employeeIds },
              status: "PENDING",
              month: nextMonth,
              year: nextYear,
            },
            select: { amount: true, employeeId: true },
          }),
        ])
      : [[], [], []];

    const remainingByEmployee: Record<string, number> = {};
    const nextMonthByEmployee: Record<string, number> = {};
    for (const empId of employeeIds) { remainingByEmployee[empId] = 0; nextMonthByEmployee[empId] = 0; }
    for (const inst of pendingInstallments) {
      const empId = inst.Loan.employeeId;
      remainingByEmployee[empId] = (remainingByEmployee[empId] || 0) + Number(inst.amount || 0);
    }
    for (const sch of pendingAdvSchedules) {
      remainingByEmployee[sch.employeeId] = (remainingByEmployee[sch.employeeId] || 0) + Number(sch.amount || 0);
    }
    for (const sch of nextMonthAdvSchedules) {
      nextMonthByEmployee[sch.employeeId] = (nextMonthByEmployee[sch.employeeId] || 0) + Number(sch.amount || 0);
    }

    const isApplied = run.status === "LOCKED";
    const itemsWithRemaining = run.Items.map((item) => {
      const pending = Number(remainingByEmployee[item.employeeId] || 0);
      // For non-locked runs, this month's deductions are not yet applied to records.
      const deductedThisRun = Number(item.advancesAmount || 0) + Number(item.loansAmount || 0);
      const remaining = isApplied ? pending : Math.max(0, pending - deductedThisRun);
      const nextMonthScheduled = Number(nextMonthByEmployee[item.employeeId] || 0);
      return {
        ...item,
        advanceScheduledNextMonth: Math.max(0, Math.round(nextMonthScheduled * 100) / 100),
        remainingAdvanceLoanBalance: Math.max(0, Math.round(remaining * 100) / 100),
      };
    });

    return NextResponse.json({ ...run, Items: itemsWithRemaining });
  } catch (error) {
    console.error("GET /api/hr/payroll/[id] error:", error);
    return NextResponse.json({ error: errorMessage(error, "تعذر تحميل تفاصيل كشف الرواتب. أعد المحاولة.") }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("hrPayroll", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const run = await prisma.payrollRun.findUnique({
      where: { id },
      select: { id: true, status: true, companyId: true, journalEntryId: true, disbursedAt: true },
    });
    if (!run) {
      return NextResponse.json({ error: "كشف الرواتب غير موجود" }, { status: 404 });
    }
    const denied = crossCompanyResponse(actor, run.companyId);
    if (denied) return denied;

    // Defence in depth: an approved run may already carry financial effects even
    // if it is not locked (or if a future change stops marking it LOCKED).
    const items = await prisma.payrollItem.findMany({ where: { payrollRunId: id }, select: { id: true } });
    const itemIds = items.map((item) => item.id);
    const [advances, loanInstallments, bonuses, penalties] = itemIds.length
      ? await Promise.all([
          prisma.employeeAdvanceSchedule.count({ where: { payrollItemId: { in: itemIds } } }),
          prisma.loanInstallment.count({ where: { payrollItemId: { in: itemIds } } }),
          prisma.employeeBonus.count({ where: { payrollItemId: { in: itemIds } } }),
          prisma.employeePenalty.count({ where: { payrollItemId: { in: itemIds } } }),
        ])
      : [0, 0, 0, 0];
    const hasEffects =
      Boolean(run.journalEntryId || run.disbursedAt) ||
      advances + loanInstallments + bonuses + penalties > 0 ||
      // A locked run always posted its accrual; never erase one, even if the
      // journal link is somehow missing.
      run.status === "LOCKED";

    if (hasEffects) {
      // A run that already moved money is not erased: it is cancelled, every
      // effect it posted is reversed, and it goes back to draft. The reason is
      // required because that reversal has to be explainable later.
      const body = await request.json().catch(() => ({}));
      const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
      if (reason.length < 3) {
        return NextResponse.json(
          {
            error:
              "كشف الرواتب ده ليه أثر مالي، فمش بيتمسح — بيتلغى ويرجع مسودة. اكتب سبب الإلغاء الأول.",
            code: "CANCEL_REASON_REQUIRED",
            canCancel: true,
          },
          { status: 409 },
        );
      }
      const cancelled = await cancelPayrollRun(id, actor.id, reason, {
        // The screen asks for this explicitly when the sheet was already paid:
        // the payout voucher is reversed and the cash returns before the cancel.
        reversePayout: body?.reversePayout === true,
      });
      return NextResponse.json({ ok: true, cancelled: true, run: cancelled });
    }

    // The run is logged before it goes: the log keeps what was deleted.
    const runBefore = await prisma.payrollRun.findUnique({
      where: { id },
      include: { Items: true },
    });
    claimAudit("PayrollRun");

    await auditTransaction(async (tx) => {
      await recordAudit(tx, { entity: "PayrollRun", entityId: id, action: "DELETE", before: runBefore });
      await tx.payrollItemComponent.deleteMany({ where: { PayrollItem: { payrollRunId: id } } });
      await tx.payrollItem.deleteMany({ where: { payrollRunId: id } });
      await deletePayrollRunJournal(tx, id, runBefore?.companyId ?? undefined);
      await tx.payrollRun.delete({ where: { id } });
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof PayrollRefusal) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("DELETE /api/hr/payroll/[id] error:", error);
    return NextResponse.json({ error: errorMessage(error, "فشل حذف كشف الرواتب") }, { status: 500 });
  }
}

export const DELETE = withApiErrors(DELETE__raw);
