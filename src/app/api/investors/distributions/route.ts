import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const companyId = new URL(request.url).searchParams.get("companyId");
    // Cycles created after the companyId column carry it; older ones are matched
    // through their investors so nothing disappears from the list.
    const cycles = await prisma.investorDistributionCycle.findMany({
      where: companyId
        ? {
            OR: [
              { companyId },
              { companyId: null, distributions: { some: { investor: { companyId } } } },
            ],
          }
        : undefined,
      include: {
        distributions: {
          include: { investor: { include: { company: { select: { id: true, name: true, nameAr: true } } } } },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(cycles);
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch distribution cycles" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("investors", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const body = await request.json();
    const { cycleDate, notes } = body;
    const companyId = body.companyId != null ? String(body.companyId).trim() : "";
    const totalProfit = Number(body.totalProfit);

    if (!companyId) {
      return NextResponse.json(
        { error: "لازم تحدد الشركة اللي التوزيع بيتحسب عليها", code: "COMPANY_REQUIRED" },
        { status: 400 }
      );
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!Number.isFinite(totalProfit) || totalProfit <= 0) {
      return NextResponse.json(
        { error: "إجمالي الربح لازم يكون رقم أكبر من صفر", code: "INVALID_TOTAL_PROFIT" },
        { status: 400 }
      );
    }
    const cycleDateValue = new Date(cycleDate);
    if (!cycleDate || Number.isNaN(cycleDateValue.getTime())) {
      return NextResponse.json({ error: "تاريخ التوزيع غير صالح", code: "INVALID_CYCLE_DATE" }, { status: 400 });
    }

    const investors = await prisma.investor.findMany({
      where: { isActive: true, companyId },
    });

    // ownershipPct is optional; investors without a recorded % contribute 0.
    const totalOwnership = investors.reduce((sum, inv) => sum + (inv.ownershipPct ?? 0), 0);

    if (totalOwnership === 0) {
      return NextResponse.json(
        { error: "لا يوجد مستثمرون نشطون في هذه الشركة لهم نسبة ملكية", code: "NO_ACTIVE_INVESTORS" },
        { status: 400 }
      );
    }
    if (totalOwnership > 100.0001) {
      return NextResponse.json(
        {
          error: `مجموع نسب ملكية المستثمرين النشطين ${totalOwnership.toLocaleString("ar-EG")}% وأكبر من 100%. صحّح النسب قبل التوزيع.`,
          code: "OWNERSHIP_EXCEEDS_100",
          totalOwnership,
        },
        { status: 400 }
      );
    }

    const cycle = await prisma.investorDistributionCycle.create({
      data: {
        companyId,
        cycleDate: cycleDateValue,
        totalProfit,
        notes,
        distributions: {
          create: investors.map((investor) => ({
            investorId: investor.id,
            amount: ((investor.ownershipPct ?? 0) / totalOwnership) * totalProfit,
          })),
        },
      },
      include: {
        distributions: {
          include: { investor: true },
        },
      },
    });

    return NextResponse.json(cycle, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "Failed to create distribution cycle" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
