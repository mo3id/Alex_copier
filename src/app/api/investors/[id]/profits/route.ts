import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";


async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAction("investors", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json(
        { error: "مبلغ الربح يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 },
      );
    }

    const investor = await prisma.investor.findUnique({
      where: { id },
      select: { id: true, name: true, companyId: true },
    });
    if (!investor) {
      return NextResponse.json({ error: "المستثمر غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    const foreignInvestor = crossCompanyResponse(actor as CompanyScopedActor, investor.companyId);
    if (foreignInvestor) return foreignInvestor;


    const cycleDate = body.profitDate ? new Date(body.profitDate) : new Date();
    if (Number.isNaN(cycleDate.getTime())) {
      return NextResponse.json({ error: "تاريخ الربح غير صالح", code: "INVALID_DATE" }, { status: 400 });
    }

    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim() : null;

    const distribution = await auditTransaction(async (tx) => {
      const cycle = await tx.investorDistributionCycle.create({
        data: {
          cycleDate,
          totalProfit: amount,
          notes,
        },
      });
      return tx.investorDistribution.create({
        data: {
          cycleId: cycle.id,
          investorId: id,
          amount,
        },
        include: {
          cycle: { select: { id: true, cycleDate: true, notes: true } },
        },
      });
    });

    return NextResponse.json(distribution, { status: 201 });
  } catch (error) {
    console.error("[investor-profits] POST failed:", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
