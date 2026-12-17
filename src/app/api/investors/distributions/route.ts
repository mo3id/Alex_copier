import { withApiErrors } from "@/lib/api-errors";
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
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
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

    // ownershipPct is optional; investors without a recorded % get nothing.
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

    // Each investor takes exactly their ownership percentage of the profit,
    // not a share of whatever percentage happens to be recorded. With less than
    // 100% owned the remainder stays undistributed and is reported, rather than
    // silently handed to the recorded investors.
    const shares = investors.map((investor) => ({
      investorId: investor.id,
      amount: round2((totalProfit * (investor.ownershipPct ?? 0)) / 100),
    }));
    const allocated = round2(shares.reduce((sum, share) => sum + share.amount, 0));
    const roundingDifference = round2(totalProfit - allocated);
    const fullyOwned = Math.abs(totalOwnership - 100) < 0.0001;
    if (fullyOwned && roundingDifference !== 0 && shares.length > 0) {
      // A few piastres of rounding belong to the last investor, not to nobody.
      shares[shares.length - 1].amount = round2(shares[shares.length - 1].amount + roundingDifference);
    }
    const unallocatedProfit = fullyOwned ? 0 : round2(totalProfit - allocated);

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

    return NextResponse.json({ ...cycle, unallocatedProfit }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
