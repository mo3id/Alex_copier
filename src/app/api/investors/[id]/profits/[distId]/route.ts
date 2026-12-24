import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, type CompanyScopedActor } from "@/lib/company-scope";


async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string; distId: string }> },
) {
  try {
    const actor = await requireAction("investors", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, distId } = await params;
    const dist = await prisma.investorDistribution.findUnique({
      where: { id: distId },
      select: { id: true, investorId: true, cycleId: true, amount: true, investor: { select: { companyId: true } } },
    });
    if (!dist || dist.investorId !== id) {
      return NextResponse.json(
        { error: "سجل الربح غير موجود", code: "PROFIT_NOT_FOUND" },
        { status: 404 },
      );
    }
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, dist.investor.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const [profitSum, paidSum] = await Promise.all([
      prisma.investorDistribution.aggregate({ where: { investorId: id }, _sum: { amount: true } }),
      prisma.treasuryTransaction.aggregate({
        where: { investorId: id, voucherType: "PAYMENT", status: "POSTED", isDeleted: false },
        _sum: { amount: true },
      }),
    ]);
    const remainingAfterDelete = Number(((profitSum._sum.amount ?? 0) - dist.amount - (paidSum._sum.amount ?? 0)).toFixed(2));
    if (remainingAfterDelete < 0) {
      return NextResponse.json(
        { error: "لا يمكن حذف هذه التوزيعة لأن المستثمر صرف منها بالفعل وسيصبح رصيده سالباً", code: "PROFIT_ALREADY_PAID" },
        { status: 400 },
      );
    }

    await auditTransaction(async (tx) => {
      await tx.investorDistribution.delete({ where: { id: distId } });
      const siblings = await tx.investorDistribution.count({ where: { cycleId: dist.cycleId } });
      if (siblings === 0) {
        await tx.investorDistributionCycle.delete({ where: { id: dist.cycleId } });
      }
    });

    return NextResponse.json({ ok: true, id: distId });
  } catch (error) {
    console.error("[investor-profits/[distId]] DELETE failed:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
