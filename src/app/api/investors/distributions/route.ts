import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";

async function GET__raw() {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized" }, { status: authed ? 403 : 401 });
    }
    const cycles = await prisma.investorDistributionCycle.findMany({
      include: {
        distributions: {
          include: { investor: true },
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
    const { cycleDate, totalProfit, notes } = body;

    const investors = await prisma.investor.findMany({
      where: { isActive: true },
    });

    // ownershipPct is optional; investors without a recorded % contribute 0.
    const totalOwnership = investors.reduce((sum, inv) => sum + (inv.ownershipPct ?? 0), 0);

    if (totalOwnership === 0) {
      return NextResponse.json({ error: "لا يوجد مستثمرون نشطون", code: "NO_ACTIVE_INVESTORS" }, { status: 400 });
    }

    const cycle = await prisma.investorDistributionCycle.create({
      data: {
        cycleDate: new Date(cycleDate),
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
