import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { oppositeDirection } from "@/lib/workshop-daily";
import { reverseWorkshopMovementEntry } from "@/lib/workshop-ledger";

const FINANCE_ROLES = ["ACCOUNTANT", "GENERAL_MANAGER", "COMPANY_MANAGER"] as const;

/**
 * Cancel a confirmed workshop-daily movement without erasing it.
 *
 * The original row stays exactly as it was and a second row of the opposite
 * direction, same amount and same category cancels it, carrying the reason the
 * accountant typed. Nothing is deleted: the day's book still shows what was
 * taken and what was put back, and the movement cannot be reversed twice.
 */
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(...FINANCE_ROLES);
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: "عكس الحركة للمحاسب أو المدير فقط", code: "REVERSE_FORBIDDEN" },
        { status: authed ? 403 : 401 },
      );
    }
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reason = String((body as { reason?: unknown }).reason ?? "").trim();
    if (!reason) {
      return NextResponse.json(
        { error: "سبب عكس الحركة مطلوب", code: "REASON_REQUIRED" },
        { status: 400 },
      );
    }

    return await auditTransaction(async (db) => {
      const tx = await db.workshopTransaction.findUnique({
        where: { id },
        include: { book: true, category: true },
      });
      if (!tx) {
        return NextResponse.json({ error: "الحركة غير موجودة", code: "WORKSHOP_TX_NOT_FOUND" }, { status: 404 });
      }
      if (tx.status !== "CONFIRMED") {
        return NextResponse.json(
          { error: "الحركة المؤكدة فقط هي اللي تتلغي", code: "NOT_CONFIRMED" },
          { status: 409 },
        );
      }
      if (tx.book.status !== "OPEN") {
        return NextResponse.json({ error: "اليوم مقفول — لا يمكن العكس", code: "BOOK_CLOSED" }, { status: 409 });
      }

      const already = await db.workshopTransaction.findFirst({
        where: { reversesTransactionId: id },
        select: { id: true },
      });
      if (already) {
        return NextResponse.json(
          { error: "الحركة دي اتلغت قبل كده", code: "ALREADY_REVERSED" },
          { status: 409 },
        );
      }

      // The expense the confirmation posted has to go with it, otherwise the
      // reversal would leave the company's expenses carrying a movement the
      // workshop no longer shows.
      if (tx.direction === "OUT" && tx.expenseId) {
        await db.expense.deleteMany({ where: { id: tx.expenseId } });
      }

      const reversal = await db.workshopTransaction.create({
        data: {
          bookId: tx.bookId,
          companyId: tx.companyId,
          direction: oppositeDirection(tx.direction),
          amount: tx.amount,
          categoryId: tx.categoryId,
          reason: `عكس حركة — ${reason}`,
          revenueType: tx.revenueType,
          customerId: tx.customerId,
          status: "CONFIRMED",
          createdBy: actor.id,
          confirmedBy: actor.id,
          confirmedAt: new Date(),
          reversesTransactionId: tx.id,
        },
        include: { category: { select: { id: true, name: true } } },
      });

      // The cancelling row carries no entry of its own: the entry to undo is the
      // one the confirmed movement posted, and undoing it means crediting back
      // the very account that was debited. Posting the cancelling row as if it
      // were a fresh movement turned a reversed expense into revenue — a
      // cancelled 40 of workshop expense came back as 40 of workshop income.
      await reverseWorkshopMovementEntry(db as never, {
        companyId: tx.companyId,
        movementId: tx.id,
        reason: reversal.reason,
      });

      await db.approvalLog.create({
        data: {
          userId: actor.id,
          action: "REVERSE_WORKSHOP_TX",
          entityType: "WorkshopTransaction",
          entityId: tx.id,
          notes: reason,
        },
      });

      return NextResponse.json({ ...reversal, reversedTransactionId: tx.id });
    });
  } catch {
    return NextResponse.json({ error: "تعذر عكس الحركة. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
