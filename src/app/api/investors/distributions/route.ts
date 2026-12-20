import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  canActInTreasuryCompany,
  reportCompanyIds,
  type CompanyScopedActor,
} from "@/lib/company-scope";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const requestedCompanyId = new URL(request.url).searchParams.get("companyId");
    const actor = user as CompanyScopedActor;
    if (requestedCompanyId && !canActInTreasuryCompany(actor, requestedCompanyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    const allowedCompanyIds = requestedCompanyId ? [requestedCompanyId] : reportCompanyIds(actor);
    const cycles = await prisma.investorDistributionCycle.findMany({
      where:
        allowedCompanyIds === null
          ? undefined
          : {
              // Cycles saved after the companyId column carry it; older rows
              // (null) are still matched through their investors.
              OR: [
                { companyId: { in: allowedCompanyIds } },
                { companyId: null, distributions: { some: { investor: { companyId: { in: allowedCompanyIds } } } } },
              ],
            },
      include: {
        distributions: {
          include: { investor: { include: { company: { select: { id: true, name: true, nameAr: true } } } } },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(cycles);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("investors", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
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
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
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

    // One distribution per company per cycle date. Saving the same month twice
    // doubled every investor's owed balance with no warning, and the duplicate
    // could not be undone from the screen.
    const dayStart = new Date(Date.UTC(
      cycleDateValue.getUTCFullYear(),
      cycleDateValue.getUTCMonth(),
      cycleDateValue.getUTCDate(),
    ));
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    const duplicate = await prisma.investorDistributionCycle.findFirst({
      where: {
        cycleDate: { gte: dayStart, lt: dayEnd },
        distributions: { some: { investor: { companyId } } },
      },
      select: { id: true },
    });
    if (duplicate) {
      return NextResponse.json(
        {
          error: `يوجد توزيع أرباح مسجل بالفعل لهذه الشركة في نفس التاريخ (${cycleDateValue.toISOString().slice(0, 10)}). احذف التوزيع السابق قبل إعادة التوزيع.`,
          code: "DUPLICATE_CYCLE",
          cycleId: duplicate.id,
        },
        { status: 409 },
      );
    }

    const investors = await prisma.investor.findMany({
      where: { isActive: true, companyId },
    });

    // Profit is split by each investor's agreed monthly profit (the amount the
    // owner agreed to take each month), never by an ownership percentage. An
    // investor with no agreed monthly profit takes no share, and when nobody in
    // the company has one there is nothing to split.
    const totalMonthlyProfit = round2(
      investors.reduce((sum, inv) => sum + Math.max(0, Number(inv.monthlyProfit) || 0), 0),
    );

    if (totalMonthlyProfit <= 0) {
      return NextResponse.json(
        {
          error: "مفيش مستثمر نشط في الشركة دي له ربح شهري أكبر من صفر. حدد الربح الشهري للمستثمرين قبل توزيع الأرباح.",
          code: "NO_MONTHLY_PROFIT",
        },
        { status: 400 }
      );
    }

    const shares = investors
      .map((investor) => ({
        investorId: investor.id,
        amount: round2(
          (totalProfit * Math.max(0, Number(investor.monthlyProfit) || 0)) / totalMonthlyProfit,
        ),
      }))
      .filter((share) => share.amount > 0);

    if (shares.length === 0) {
      return NextResponse.json(
        {
          error: "إجمالي الربح صغير جدًا على نسب الأرباح الشهرية المسجلة، فمفيش حصة تستحق لأي مستثمر.",
          code: "NO_ALLOCATABLE_SHARE",
        },
        { status: 400 }
      );
    }

    const allocated = round2(shares.reduce((sum, share) => sum + share.amount, 0));
    const roundingDifference = round2(totalProfit - allocated);
    if (roundingDifference !== 0) {
      // A few piastres of rounding belong to the last investor, not to nobody.
      shares[shares.length - 1].amount = round2(shares[shares.length - 1].amount + roundingDifference);
    }
    const unallocatedProfit = 0;

    const cycle = await prisma.investorDistributionCycle.create({
      data: {
        companyId,
        cycleDate: cycleDateValue,
        totalProfit,
        notes,
        distributions: {
          create: shares,
        },
      },
      include: {
        distributions: {
          include: { investor: true },
        },
      },
    });

    return NextResponse.json({ ...cycle, unallocatedProfit, totalMonthlyProfit }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
