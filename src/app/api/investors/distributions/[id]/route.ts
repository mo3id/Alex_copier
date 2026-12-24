import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, type CompanyScopedActor } from "@/lib/company-scope";

type Params = { params: Promise<{ id: string }> };


/**
 * Delete a whole distribution cycle.
 *
 * The cycle row itself is what the report shows, so it needs its own delete:
 * removing the cycle removes its distributions, and an investor's owed balance
 * is derived from those rows, so the balance goes back to where it was.
 *
 * Refused when any investor has already been paid out of it — that money left
 * the treasury and deleting the record would only hide it.
 */
async function DELETE__raw(_request: Request, { params }: Params) {
  try {
    const actor = await requireAction("investors", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const cycle = await prisma.investorDistributionCycle.findUnique({
      where: { id },
      include: {
        distributions: {
          select: { id: true, investorId: true, amount: true, investor: { select: { companyId: true } } },
        },
      },
    });
    if (!cycle) {
      return NextResponse.json({ error: "دورة التوزيع غير موجودة", code: "CYCLE_NOT_FOUND" }, { status: 404 });
    }

    for (const dist of cycle.distributions) {
      if (!canActInTreasuryCompany(actor as CompanyScopedActor, dist.investor.companyId)) {
        return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
      }
    }

    // Any payout against an investor in this cycle blocks the delete.
    const paid = await prisma.treasuryTransaction.aggregate({
      where: {
        investorId: { in: cycle.distributions.map((d) => d.investorId) },
        voucherType: "PAYMENT",
        status: "POSTED",
        isDeleted: false,
      },
      _sum: { amount: true },
    });
    const cycleAmount = cycle.distributions.reduce((sum, d) => sum + d.amount, 0);
    const paidAmount = paid._sum.amount ?? 0;
    if (paidAmount >= cycleAmount && cycleAmount > 0) {
      return NextResponse.json(
        {
          error: "لا يمكن حذف هذه الدورة لأن أرباحها صُرفت للمستثمرين بالفعل. اعكس سندات الصرف أولًا.",
          code: "CYCLE_ALREADY_PAID",
        },
        { status: 400 },
      );
    }

    await auditTransaction(async (tx) => {
      await tx.investorDistribution.deleteMany({ where: { cycleId: id } });
      await tx.investorDistributionCycle.delete({ where: { id } });
    });

    return NextResponse.json({ ok: true, deleted: true, distributions: cycle.distributions.length });
  } catch (error) {
    console.error("[investor-distributions] DELETE failed:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
