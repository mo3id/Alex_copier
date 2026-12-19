import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";
import { postJournalEntry } from "@/lib/accounting/journal";

// TEMPORARY. The stock adjustment that made the test purchase reversible is now
// itself surplus: the purchase it enabled was deleted, so its 600 must come back
// off 1200 and 5901 by a counter-entry (the original stays visible). Runs once.
export async function POST() {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const movementId = "cmxuaf6yz000207jsu7xhqgwi";
  const original = await prisma.journalEntry.findFirst({
    where: { referenceType: "STOCK_ADJUSTMENT", referenceId: movementId },
    include: { items: true },
  });
  if (!original) return NextResponse.json({ error: "adjustment entry not found", code: "NOT_FOUND" }, { status: 404 });
  const existingReversal = await prisma.journalEntry.findFirst({
    where: { referenceType: "STOCK_ADJUSTMENT_REVERSAL", referenceId: movementId },
    select: { id: true },
  });
  if (existingReversal) return NextResponse.json({ ok: true, alreadyReversed: true, id: existingReversal.id });

  const entryId = await prisma.$transaction(async (tx) => {
    return postJournalEntry(tx, {
      companyId: original.companyId,
      date: new Date(),
      description: `عكس تسوية مخزون تجريبية: ${original.description}`,
      referenceType: "STOCK_ADJUSTMENT_REVERSAL",
      referenceId: movementId,
      lines: original.items.map((item) => ({
        accountId: item.accountId,
        debit: item.credit,
        credit: item.debit,
      })),
    });
  });
  return NextResponse.json({ ok: true, entryId });
}
