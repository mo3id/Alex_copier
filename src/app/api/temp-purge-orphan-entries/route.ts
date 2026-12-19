import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";

// TEMPORARY, runs once. Owner decision of 19 Dec:
//  1. delete the 24 company3 entries that reference sales orders that no longer
//     exist (exported first to kappa-24-entries-deleted-2026-12-19.csv),
//  2. then, per customer, move any credit balance on 1100 to a new liability
//     account «دفعات مقدمة من عملاء» with one clear entry per customer.
// Removed from the repo right after it runs.
export async function POST(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const body = await request.json().catch(() => ({}));
  if (body?.confirm !== "DELETE_ORPHAN_SALES_ENTRIES") {
    return NextResponse.json({ error: "confirm required", code: "CONFIRM_REQUIRED" }, { status: 400 });
  }
  const companyId = "company3";

  const liveOrders = await prisma.salesOrder.findMany({ where: { companyId }, select: { id: true } });
  const liveIds = liveOrders.map((o) => o.id);
  const orphans = await prisma.journalEntry.findMany({
    where: {
      companyId,
      referenceType: "SalesOrder",
      items: { some: { account: { code: "1100" } } },
      NOT: { referenceId: { in: liveIds } },
    },
    select: { id: true, entryNumber: true },
  });
  if (orphans.length !== 0 && orphans.length !== 24) {
    return NextResponse.json({ error: `expected 24, found ${orphans.length}`, code: "COUNT_MISMATCH", found: orphans.length }, { status: 409 });
  }

  const result = await prisma.$transaction(async (tx) => {
    const items = await tx.journalEntryItem.deleteMany({ where: { journalEntryId: { in: orphans.map((o) => o.id) } } });
    const entries = await tx.journalEntry.deleteMany({ where: { id: { in: orphans.map((o) => o.id) } } });

    const receivable = await resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE");
    let advance = await tx.account.findFirst({ where: { companyId, code: "2102" }, select: { id: true } });
    if (!advance) {
      advance = await tx.account.create({
        data: { companyId, code: "2102", name: "دفعات مقدمة من عملاء", accountType: "LIABILITY", isActive: true },
        select: { id: true },
      });
    }

    const [orders, payments, customers] = await Promise.all([
      tx.salesOrder.findMany({ where: { companyId }, select: { customerId: true, total: true } }),
      tx.customerPayment.findMany({ where: { companyId }, select: { customerId: true, amount: true } }),
      tx.customer.findMany({ where: { companyId }, select: { id: true, name: true } }),
    ]);
    const nameById = new Map(customers.map((c) => [c.id, c.name]));
    const debit = new Map<string, number>();
    const credit = new Map<string, number>();
    for (const o of orders) debit.set(o.customerId, (debit.get(o.customerId) ?? 0) + Number(o.total ?? 0));
    for (const p of payments) credit.set(p.customerId, (credit.get(p.customerId) ?? 0) + Number(p.amount ?? 0));

    const moves: Array<{ customerId: string; name: string; amount: number; entryId: string }> = [];
    for (const [customerId, paid] of credit) {
      const net = Math.round(((debit.get(customerId) ?? 0) - paid) * 100) / 100;
      if (net >= -0.005) continue;
      const amount = Math.round(Math.abs(net) * 100) / 100;
      const name = nameById.get(customerId) ?? customerId;
      const entryId = await postJournalEntry(tx, {
        companyId,
        date: new Date(),
        description: `تحويل رصيد دائن للعميل ${name} إلى دفعات مقدمة من عملاء`,
        referenceType: "CUSTOMER_ADVANCE_TRANSFER",
        referenceId: customerId,
        lines: [
          { accountId: receivable, debit: amount, credit: 0 },
          { accountId: advance.id, debit: 0, credit: amount },
        ],
      });
      moves.push({ customerId, name, amount, entryId });
    }

    return {
      deletedItems: items.count,
      deletedEntries: entries.count,
      advanceAccountId: advance.id,
      moves,
      movedTotal: Math.round(moves.reduce((s, m) => s + m.amount, 0) * 100) / 100,
    };
  }, { timeout: 120_000 });

  return NextResponse.json({ ok: true, ...result, entryNumbers: orphans.map((o) => o.entryNumber) });
}
