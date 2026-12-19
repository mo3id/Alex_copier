import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";

// TEMPORARY. Deletes the 24 company3 entries that reference sales orders which no
// longer exist (owner decision, exported first to
// kappa-24-entries-deleted-2026-12-19.csv). Removed from the repo right after it
// runs once.
export async function POST(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const body = await request.json().catch(() => ({}));
  if (body?.confirm !== "DELETE_ORPHAN_SALES_ENTRIES") {
    return NextResponse.json({ error: "confirm required", code: "CONFIRM_REQUIRED" }, { status: 400 });
  }
  const companyId = "company3";
  const orphans = await prisma.journalEntry.findMany({
    where: {
      companyId,
      referenceType: "SalesOrder",
      items: { some: { account: { code: "1100" } } },
      NOT: { referenceId: { in: (await prisma.salesOrder.findMany({ where: { companyId }, select: { id: true } })).map((o) => o.id) } },
    },
    select: { id: true, entryNumber: true },
  });
  if (orphans.length !== 24) {
    return NextResponse.json({ error: `expected 24, found ${orphans.length}`, code: "COUNT_MISMATCH", found: orphans.length }, { status: 409 });
  }
  const ids = orphans.map((o) => o.id);
  const result = await prisma.$transaction(async (tx) => {
    const items = await tx.journalEntryItem.deleteMany({ where: { journalEntryId: { in: ids } } });
    const entries = await tx.journalEntry.deleteMany({ where: { id: { in: ids } } });
    return { items: items.count, entries: entries.count };
  }, { timeout: 60_000 });
  return NextResponse.json({ ok: true, ...result, numbers: orphans.map((o) => o.entryNumber) });
}
