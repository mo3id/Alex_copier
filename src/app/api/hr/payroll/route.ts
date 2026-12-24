import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import type { CompanyScopedActor } from "@/lib/company-scope";
import { notifyPayrollReady, notifyPayrollApproved } from "@/lib/hr/hr-notifications";
import {
  calculatePayrollRun,
  previewOffCycleRun,
  listPayrollScopeDepartments,
  approvePayrollRun,
  lockPayrollRun,
  disbursePayrollRun,
} from "@/lib/services/hr/payroll-service";
import { errorMessage } from "@/lib/prisma-errors";
import { Prisma } from "@/generated/prisma/client";
import {
  scopedRecord,
  crossCompanyResponse,
  hrCompanyListFilter,
  resolveEmployeeCompanyId,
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
    const runId = searchParams.get("runId");
    const monthStr = searchParams.get("month");
    const yearStr = searchParams.get("year");

    if (runId) {
      const run = await prisma.payrollRun.findUnique({
        where: { id: runId },
        include: {
          Period: true,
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

      // A run of another company must not be readable through the query.
      const denied = crossCompanyResponse(actor, run.companyId);
      if (denied) return denied;

      return NextResponse.json(run);
    }

    const where: Prisma.PayrollRunWhereInput = {};
    const scopeCompanyId = hrCompanyListFilter(actor, searchParams.get("companyId"));
    if (scopeCompanyId) where.companyId = scopeCompanyId;
    if (monthStr && yearStr) {
      where.Period = {
        month: parseInt(monthStr),
        year: parseInt(yearStr),
      };
    }

    const runs = await prisma.payrollRun.findMany({
      where,
      orderBy: [{ Period: { year: "desc" } }, { Period: { month: "desc" } }, { createdAt: "desc" }],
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
        _count: { select: { Items: true } },
      },
    });

    // The screen has to show the payout, not a flag written once: the voucher
    // that actually left the treasury, with its number and date. A run paid but
    // still reading «مقفل» invites a second payment of the same salaries.
    const payouts = await prisma.treasuryTransaction.findMany({
      where: {
        payrollRunId: { in: runs.map((run) => run.id) },
        direction: "OUT",
        status: "POSTED",
        isDeleted: false,
      },
      select: { id: true, payrollRunId: true, voucherNumber: true, amount: true, transactionDate: true, treasuryId: true },
      orderBy: { transactionDate: "asc" },
    });
    const payoutByRun = new Map<string, typeof payouts>();
    for (const payout of payouts) {
      if (!payout.payrollRunId) continue;
      const list = payoutByRun.get(payout.payrollRunId) ?? [];
      list.push(payout);
      payoutByRun.set(payout.payrollRunId, list);
    }
    const withPayouts = runs.map((run) => {
      const list = payoutByRun.get(run.id) ?? [];
      const paid = Math.round(list.reduce((sum, voucher) => sum + Number(voucher.amount ?? 0), 0) * 100) / 100;
      return {
        ...run,
        // What really left the box for this sheet, and the first voucher that
        // did it: the screen shows the number, the date and the amount.
        paidFromTreasury: paid,
        payoutVouchers: list.map((voucher) => ({
          id: voucher.id,
          voucherNumber: voucher.voucherNumber,
          amount: Number(voucher.amount ?? 0),
          date: voucher.transactionDate,
        })),
      };
    });

    return NextResponse.json(withPayouts);
  } catch (error) {
    console.error("GET /api/hr/payroll error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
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
    const { action, companyId: requestedCompanyId, month, year, runId } = body;
    // A company-scoped user always acts on their own company; a group-level
    // user names the company they work on.
    const companyId = resolveEmployeeCompanyId(actor, requestedCompanyId);
    const actorId = actor.id;

    // A group-level user (the general manager) has no company of his own, and
    // the approve/lock/disburse actions name a run that already belongs to one.
    // Requiring a company up front rejected those requests with a generic
    // "بيانات ناقصة" and left the approve button doing nothing at all. Only the
    // actions that actually work on a company demand one.
    const requireCompany = () =>
      companyId
        ? null
        : NextResponse.json({ error: "اختر الشركة اللي الكشف بتاعها قبل المتابعة", code: "COMPANY_REQUIRED" }, { status: 400 });

    // ─── OFF-CYCLE PREVIEW (read-only) ────────────
    if (action === "preview-off-cycle") {
      const missingCompany = requireCompany();
      if (missingCompany) return missingCompany;
      if (!month || !year) {
        return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      }
      return NextResponse.json(
        await previewOffCycleRun({ companyId: companyId!, month: Number(month), year: Number(year), scope: body.scope }),
      );
    }
    if (action === "scope-departments") {
      const missingCompany = requireCompany();
      if (missingCompany) return missingCompany;
      return NextResponse.json(await listPayrollScopeDepartments(companyId!));
    }

    // ─── CALCULATE ────────────────────────────────
    if (action === "calculate") {
      const missingCompany = requireCompany();
      if (missingCompany) return missingCompany;
      if (!month || !year) {
        return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      }

      const payrollRun = await calculatePayrollRun({
        companyId: companyId!,
        month: Number(month),
        year: Number(year),
        actorId,
        scope: body.scope ?? undefined,
      });

      notifyPayrollReady({ month: Number(month), year: Number(year), actorId }).catch(() => {});

      return NextResponse.json(payrollRun, { status: 201 });
    }

    // ─── APPROVE ──────────────────────────────────
    if (action === "approve") {
      if (!runId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      const scoped = await scopedRecord(actor, "كشف الرواتب", () => prisma.payrollRun.findUnique({ where: { id: runId } }));
      if ("response" in scoped) return scoped.response;

      try {
        const updated = await approvePayrollRun(runId, actorId);
        notifyPayrollApproved({ month: updated.Period.month, year: updated.Period.year, actorId }).catch(() => {});

        return NextResponse.json(updated);
      } catch (error) {
        // The refusal names the accounts that are missing, and the screen needs
        // to know which company to open so the button can take the accountant
        // there instead of leaving them to hunt for the tab.
        return NextResponse.json(
          {
            error: errorMessage(error, "تعذر اعتماد كشف الرواتب. أعد المحاولة."),
            companyId: "record" in scoped ? scoped.record.companyId : null,
          },
          { status: 400 },
        );
      }
    }

    // ─── LOCK ─────────────────────────────────────
    if (action === "lock") {
      if (!runId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      const scoped = await scopedRecord(actor, "كشف الرواتب", () => prisma.payrollRun.findUnique({ where: { id: runId } }));
      if ("response" in scoped) return scoped.response;

      const result = await lockPayrollRun(runId, actorId);
      return NextResponse.json(result);
    }

    // ─── DISBURSE ─────────────────────────────────
    if (action === "disburse") {
      if (!runId) return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
      const scoped = await scopedRecord(actor, "كشف الرواتب", () => prisma.payrollRun.findUnique({ where: { id: runId } }));
      if ("response" in scoped) return scoped.response;

      const result = await disbursePayrollRun({
        runId,
        actorId,
        treasuryAccountId: body.treasuryAccountId || undefined,
        treasuryId: body.treasuryId || undefined,
        disbursementMethod: body.disbursementMethod || undefined,
      });
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
  } catch (error) {
    console.error("POST /api/hr/payroll error:", error);
    return NextResponse.json({ error: errorMessage(error, "تعذر تنفيذ كشف الرواتب. أعد المحاولة.") }, { status: 400 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
