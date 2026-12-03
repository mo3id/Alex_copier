import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";

function authFailure(authed: unknown) {
  return NextResponse.json(
    { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
    { status: authed ? 403 : 401 },
  );
}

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
      select: { id: true, investorId: true, cycleId: true },
    });
    if (!dist || dist.investorId !== id) {
      return NextResponse.json(
        { error: "سجل الربح غير موجود", code: "PROFIT_NOT_FOUND" },
        { status: 404 },
      );
    }

    await prisma.$transaction(async (tx) => {
      await tx.investorDistribution.delete({ where: { id: distId } });
      const siblings = await tx.investorDistribution.count({ where: { cycleId: dist.cycleId } });
      if (siblings === 0) {
        await tx.investorDistributionCycle.delete({ where: { id: dist.cycleId } });
      }
    });

    return NextResponse.json({ ok: true, id: distId });
  } catch (error) {
    console.error("[investor-profits/[distId]] DELETE failed:", error);
    return NextResponse.json({ error: "Failed to delete investor profit" }, { status: 500 });
  }
}

export const DELETE = withApiErrors(DELETE__raw);
