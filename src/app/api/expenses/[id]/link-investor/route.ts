import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { TreasuryError, postTreasuryTransaction } from "@/lib/treasury";

/**
 * Link an existing expense to an investor so it shows as "paid" in the
 * investor statement. General manager only; the link is always chosen by hand,
 * never guessed from a name.
 *
 * Expenses created without a treasury voucher cannot appear in the statement,
 * so this endpoint creates the missing payment voucher (out of the selected or
 * default treasury) inside the same transaction as the link.
 */
async function POST__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireRole("GENERAL_MANAGER");
    if (!admin) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "هذا الإجراء للمدير العام فقط" : "انتهت جلستك أو لم تسجل الدخول. سجل الدخول من جديد.", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const investorId = typeof body?.investorId === "string" ? body.investorId.trim() : "";
    const requestedTreasuryId =
      typeof body?.treasuryId === "string" && body.treasuryId.trim() ? body.treasuryId.trim() : null;
    if (!investorId) {
      return NextResponse.json({ error: "يجب اختيار المستثمر", code: "INVESTOR_REQUIRED" }, { status: 400 });
    }

    const expense = await prisma.expense.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        amount: true,
        date: true,
        category: true,
        description: true,
        categoryId: true,
        treasuryId: true,
        treasuryTransaction: {
          select: {
            id: true,
            partyType: true,
            isDeleted: true,
            status: true,
            reversedTransactionId: true,
          },
        },
      },
    });
    if (!expense) return NextResponse.json({ error: "المصروف غير موجود", code: "NOT_FOUND" }, { status: 404 });

    const investor = await prisma.investor.findUnique({
      where: { id: investorId },
      select: { id: true, companyId: true, isActive: true },
    });
    if (!investor || investor.companyId !== expense.companyId) {
      return NextResponse.json({ error: "المستثمر غير موجود أو لا يتبع نفس شركة المصروف", code: "INVESTOR_INVALID" }, { status: 400 });
    }
    if (!investor.isActive) {
      return NextResponse.json({ error: "المستثمر غير نشط", code: "INVESTOR_INACTIVE" }, { status: 400 });
    }

    const voucher = expense.treasuryTransaction;
    const usableVoucher = voucher && !voucher.isDeleted && !voucher.reversedTransactionId;

    if (usableVoucher) {
      if (voucher.partyType === "INVESTOR") {
        return NextResponse.json({ error: "المصروف مربوط بمستثمر بالفعل", code: "ALREADY_LINKED" }, { status: 409 });
      }
      await prisma.treasuryTransaction.update({
        where: { id: voucher.id },
        data: { partyType: "INVESTOR", investorId: investor.id },
      });
      return NextResponse.json({ ok: true, expenseId: expense.id, investorId: investor.id });
    }

    await auditTransaction(async (tx) => {
      if (voucher) {
        // Release the unique expenseId so a new voucher can point at the same
        // expense (the old voucher was deleted or already reversed).
        await tx.treasuryTransaction.update({ where: { id: voucher.id }, data: { expenseId: null } });
      }
      await postTreasuryTransaction(tx, {
        companyId: expense.companyId,
        treasuryId: requestedTreasuryId || expense.treasuryId || undefined,
        direction: "OUT",
        voucherType: "PAYMENT",
        amount: expense.amount,
        transactionDate: expense.date,
        description: `مصروف (${expense.category}): ${expense.description}`,
        partyType: "INVESTOR",
        investorId: investor.id,
        expenseCategoryId: expense.categoryId || null,
        expenseId: expense.id,
        createdBy: admin.id,
        skipSideEffects: true,
      });
    }, { timeout: 30000 });

    return NextResponse.json({ ok: true, expenseId: expense.id, investorId: investor.id });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
