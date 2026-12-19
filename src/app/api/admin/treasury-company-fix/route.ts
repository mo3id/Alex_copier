import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { writeTreasuryAudit } from "@/lib/treasury";

/**
 * One-off: a voucher that carries a company but sits on a treasury of another
 * company (usually the group treasury) is moved to the treasury of the company
 * it carries. The money does not appear or disappear: it leaves the treasury it
 * was wrongly parked on and lands on the right one.
 */
async function GET__raw() {
  const actor = await requireAuth();
  if (!actor) return authFailure(actor);

  const rows = await prisma.treasuryTransaction.findMany({
    where: { isDeleted: false },
    select: {
      id: true,
      companyId: true,
      treasuryId: true,
      voucherNumber: true,
      voucherType: true,
      direction: true,
      amount: true,
      description: true,
    },
  });
  const treasuries = await prisma.treasury.findMany({ select: { id: true, name: true, companyId: true } });
  const byId = new Map(treasuries.map((treasury) => [treasury.id, treasury]));

  const mismatched = rows
    .filter((row) => Boolean(row.companyId))
    .map((row) => ({ ...row, treasury: byId.get(row.treasuryId) }))
    .filter((row) => row.treasury && row.treasury.companyId && row.treasury.companyId !== row.companyId);

  return NextResponse.json({
    count: mismatched.length,
    rows: mismatched.map((row) => ({
      id: row.id,
      companyId: row.companyId,
      voucherNumber: row.voucherNumber,
      direction: row.direction,
      amount: row.amount,
      description: row.description,
      treasuryId: row.treasuryId,
      treasuryName: row.treasury?.name,
      treasuryCompanyId: row.treasury?.companyId,
    })),
  });
}

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id: unknown): id is string => typeof id === "string") : [];
  const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim() : "تصحيح خزينة السند إلى خزينة شركته";
  if (ids.length === 0) return NextResponse.json({ error: "لازم تحدد السندات" }, { status: 400 });

  const moved: Array<Record<string, unknown>> = [];
  const refused: Array<Record<string, unknown>> = [];

  for (const id of ids) {
    const result = await prisma.$transaction(async (tx) => {
      const voucher = await tx.treasuryTransaction.findUnique({
        where: { id },
        select: {
          id: true,
          companyId: true,
          treasuryId: true,
          direction: true,
          amount: true,
          voucherNumber: true,
        },
      });
      const sourceTreasury = voucher
        ? await tx.treasury.findUnique({ where: { id: voucher.treasuryId }, select: { id: true, companyId: true, name: true } })
        : null;
      if (!voucher) return { refused: { id, reason: "السند مش موجود" } };
      if (!voucher.companyId) return { refused: { id, reason: "السند مش متسجل باسم شركة" } };
      if (sourceTreasury?.companyId === voucher.companyId) {
        return { refused: { id, reason: "السند أصلًا على خزينة شركته" } };
      }
      const target = await tx.treasury.findFirst({
        where: { companyId: voucher.companyId },
        select: { id: true, name: true },
        orderBy: { createdAt: "asc" },
      });
      if (!target) return { refused: { id, reason: "مفيش خزينة للشركة دي" } };

      const delta = voucher.direction === "IN" ? Number(voucher.amount) : -Number(voucher.amount);
      await tx.treasuryTransaction.update({ where: { id }, data: { treasuryId: target.id } });
      await tx.treasury.update({
        where: { id: voucher.treasuryId },
        data: { currentBalance: { decrement: delta } },
      });
      await tx.treasury.update({ where: { id: target.id }, data: { currentBalance: { increment: delta } } });
      await writeTreasuryAudit(tx, {
        transactionId: id,
        companyId: voucher.companyId,
        action: "EDIT",
        actorId: actor.id,
        reason,
        oldValues: { treasuryId: voucher.treasuryId, treasuryName: sourceTreasury?.name, movedToCompanyTreasury: true },
        newValues: { treasuryId: target.id, treasuryName: target.name },
      });
      return {
        moved: {
          id,
          voucherNumber: voucher.voucherNumber,
          amount: voucher.amount,
          from: sourceTreasury?.name,
          to: target.name,
        },
      };
    }, { timeout: 30_000, maxWait: 15_000 });

    if ("moved" in result && result.moved) moved.push(result.moved);
    else if ("refused" in result && result.refused) refused.push(result.refused);
  }

  return NextResponse.json({ moved, refused });
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
