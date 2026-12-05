import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireRole } from "@/lib/auth-helpers";

/**
 * Link an existing expense voucher to an investor so it shows as "paid" in the
 * investor statement. General manager only; the link is always chosen by hand,
 * never guessed from a name.
 */
async function POST__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireRole("GENERAL_MANAGER");
  if (!admin) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "هذا الإجراء للمدير العام فقط" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const investorId = typeof body?.investorId === "string" ? body.investorId.trim() : "";
  if (!investorId) {
    return NextResponse.json({ error: "يجب اختيار المستثمر", code: "INVESTOR_REQUIRED" }, { status: 400 });
  }

  const expense = await prisma.expense.findUnique({
    where: { id },
    select: { id: true, companyId: true, treasuryTransaction: { select: { id: true, partyType: true, isDeleted: true, status: true } } },
  });
  if (!expense) return NextResponse.json({ error: "المصروف غير موجود", code: "NOT_FOUND" }, { status: 404 });
  const voucher = expense.treasuryTransaction;
  if (!voucher || voucher.isDeleted) {
    return NextResponse.json(
      { error: "هذا المصروف غير مرتبط بسند خزينة، لا يمكن ربطه بمستثمر. سجّل الصرف من الخزينة بنوع مستثمر.", code: "NO_VOUCHER" },
      { status: 409 },
    );
  }
  if (voucher.partyType === "INVESTOR") {
    return NextResponse.json({ error: "المصروف مربوط بمستثمر بالفعل", code: "ALREADY_LINKED" }, { status: 409 });
  }
  const investor = await prisma.investor.findUnique({
    where: { id: investorId },
    select: { id: true, companyId: true, isActive: true },
  });
  if (!investor || investor.companyId !== expense.companyId) {
    return NextResponse.json({ error: "المستثمر غير موجود أو لا يتبع نفس شركة المصروف", code: "INVESTOR_INVALID" }, { status: 400 });
  }
  await prisma.treasuryTransaction.update({
    where: { id: voucher.id },
    data: { partyType: "INVESTOR", investorId: investor.id },
  });
  return NextResponse.json({ ok: true, expenseId: expense.id, investorId: investor.id });
}

export const POST = withApiErrors(POST__raw);
