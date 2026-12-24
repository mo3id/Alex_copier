import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { WORKSHOP_SOURCE_LABEL, WORKSHOP_UNCATEGORIZED } from "@/lib/workshop-daily";
import { postWorkshopMovementEntry } from "@/lib/workshop-ledger";

const FINANCE_ROLES = ["ACCOUNTANT", "GENERAL_MANAGER", "COMPANY_MANAGER"] as const;

async function POST__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(...FINANCE_ROLES);
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: "التأكيد للمحاسب أو المدير فقط", code: "CONFIRM_FORBIDDEN" },
        { status: authed ? 403 : 401 },
      );
    }
    const { id } = await params;

    return await auditTransaction(async (db) => {
      const tx = await db.workshopTransaction.findUnique({
        where: { id },
        include: { book: true, category: true },
      });
      if (!tx) {
        return NextResponse.json({ error: "الحركة غير موجودة", code: "WORKSHOP_TX_NOT_FOUND" }, { status: 404 });
      }
      if (tx.status !== "PENDING") {
        return NextResponse.json({ error: "هذه الحركة تم التعامل معها من قبل", code: "ALREADY_HANDLED" }, { status: 409 });
      }
      if (tx.book.status !== "OPEN") {
        return NextResponse.json({ error: "اليوم مقفول — لا يمكن التأكيد", code: "BOOK_CLOSED" }, { status: 409 });
      }

      // Claim before posting: concurrent confirmations cannot create two expenses.
      // Any posting failure rolls back the claim and all related writes.
      const claimed = await db.workshopTransaction.updateMany({
        where: { id, status: "PENDING", book: { status: "OPEN" } },
        data: { status: "CONFIRMED", confirmedBy: actor.id, confirmedAt: new Date() },
      });
      if (claimed.count !== 1) {
        return NextResponse.json({ error: "هذه الحركة تم التعامل معها من قبل", code: "ALREADY_HANDLED" }, { status: 409 });
      }

      // IN stays in the workshop cashbox; its source does not automatically imply revenue.
      let expenseId: string | null = null;
      if (tx.direction === "OUT") {
        // The category the entry was filed under, if it still belongs to this
        // company. An entry with no category posts as "uncategorised" — no
        // placeholder category is created for it.
        const category = tx.category && tx.category.companyId === tx.companyId ? tx.category : null;
        const expense = await db.expense.create({
          data: {
            companyId: tx.companyId,
            categoryId: category?.id ?? null,
            category: category?.name ?? WORKSHOP_UNCATEGORIZED,
            description: `[${WORKSHOP_SOURCE_LABEL}] ${tx.reason}`,
            amount: tx.amount,
            paidBy: tx.createdBy,
            date: tx.book.bookDate,
          },
        });
        expenseId = expense.id;
      }

      // Momen's rule: the entry posts at the moment of confirmation, gross —
      // income on 4101 and expense on 5101 — never netted at closing time.
      await postWorkshopMovementEntry(db as never, {
        companyId: tx.companyId,
        movementId: tx.id,
        direction: tx.direction === "IN" ? "IN" : "OUT",
        amount: Number(tx.amount),
        reason: tx.reason,
        date: tx.book.bookDate,
        categoryName: tx.category?.name ?? null,
      });

      const updated = await db.workshopTransaction.update({
        where: { id },
        data: { status: "CONFIRMED", confirmedBy: actor.id, expenseId },
        include: { category: { select: { id: true, name: true } } },
      });
      return NextResponse.json({ ...updated, postedToBooks: tx.direction === "OUT" });
    });
  } catch {
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
