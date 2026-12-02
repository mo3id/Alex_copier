import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { errorMessage } from "@/lib/prisma-errors";
import { scopedRecord } from "@/lib/services/hr/company-scope";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requirePageAccess("hrPayroll");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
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
        Company: { select: { id: true, name: true, nameAr: true } },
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

    // Compute remaining advance/loan balance AFTER this month for each employee.
    // "After this month" = outstanding amounts that remain once this run's deductions
    // are applied. If the run already deducted (COMPLETED/locked payroll items), the
    // DB state already reflects it; otherwise subtract this run's deducted amounts.
    const employeeIds = run.Items.map((i) => i.employeeId);
    const [pendingInstallments, pendingAdvances] = employeeIds.length
      ? await Promise.all([
          prisma.loanInstallment.findMany({
            where: {
              status: "PENDING_PAY",
              Loan: { companyId: run.companyId, employeeId: { in: employeeIds } },
            },
            select: { amount: true, Loan: { select: { employeeId: true } } },
          }),
          prisma.employeeAdvance.findMany({
            where: {
              companyId: run.companyId,
              employeeId: { in: employeeIds },
              status: { in: ["APPROVED", "DEDUCTING"] },
              payrollItemId: null,
            },
            select: { amount: true, employeeId: true },
          }),
        ])
      : [[], []];

    const remainingByEmployee: Record<string, number> = {};
    for (const empId of employeeIds) remainingByEmployee[empId] = 0;
    for (const inst of pendingInstallments) {
      const empId = inst.Loan.employeeId;
      remainingByEmployee[empId] = (remainingByEmployee[empId] || 0) + inst.amount;
    }
    for (const adv of pendingAdvances) {
      remainingByEmployee[adv.employeeId] = (remainingByEmployee[adv.employeeId] || 0) + adv.amount;
    }

    const isApplied = run.status === "LOCKED";
    const itemsWithRemaining = run.Items.map((item) => {
      const pending = remainingByEmployee[item.employeeId] || 0;
      // For non-locked runs, this month's deductions are not yet applied to records,
      // so subtract them to show "remaining after this month".
      const deductedThisRun = (item.advancesAmount || 0) + (item.loansAmount || 0);
      const remaining = isApplied ? pending : Math.max(0, pending - deductedThisRun);
      return {
        ...item,
        remainingAdvanceLoanBalance: Math.max(0, Math.round(remaining * 100) / 100),
      };
    });

    return NextResponse.json({ ...run, Items: itemsWithRemaining });
  } catch (error) {
    console.error("GET /api/hr/payroll/[id] error:", error);
    return NextResponse.json({ error: errorMessage(error, "Failed to fetch payroll run details") }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
