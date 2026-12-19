import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { postJournalEntry } from "@/lib/accounting/journal";

/**
 * Temporary one-off: reverse journal entries that were posted twice for the same
 * document.
 *
 * A reversal, not a delete: the duplicate keeps its place in the book and a
 * counter entry with the same reference cancels it, so the history still shows
 * what happened. Dry run unless `dryRun: false`.
 */
async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun !== false;
  const reason = typeof body?.reason === "string" && body.reason.trim() ? body.reason.trim() : "عكس قيد مكرر";
  const entryIds: string[] = Array.isArray(body?.entryIds)
    ? body.entryIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0)
    : [];
  if (!entryIds.length) return NextResponse.json({ error: "قائمة القيود مطلوبة.", code: "FIELDS_REQUIRED" }, { status: 400 });

  const entries = await prisma.journalEntry.findMany({
    where: { id: { in: entryIds } },
    include: { items: true },
  });

  const plan = entries.map((entry) => ({
    entryNumber: entry.entryNumber,
    referenceType: entry.referenceType,
    referenceId: entry.referenceId,
    total: Math.round(entry.items.reduce((s, i) => s + Number(i.debit ?? 0), 0) * 100) / 100,
  }));
  if (dryRun) return NextResponse.json({ dryRun: true, entries: plan });

  const created: Array<{ original: string; reversal: string }> = [];
  for (const entry of entries) {
    const reversal = await prisma.$transaction(async (tx) => {
      const id = await postJournalEntry(tx, {
        companyId: entry.companyId,
        date: new Date(),
        description: `عكس قيد مكرر ${entry.entryNumber} — ${reason}`,
        referenceType: entry.referenceType ?? undefined,
        referenceId: entry.referenceId ?? undefined,
        lines: entry.items.map((item) => ({
          accountId: item.accountId,
          debit: Number(item.credit ?? 0),
          credit: Number(item.debit ?? 0),
        })),
      });
      return id;
    }, { timeout: 20_000 });
    created.push({ original: entry.entryNumber, reversal: reversal });
  }

  return NextResponse.json({ ok: true, created }, { status: 201 });
}

export const POST = withApiErrors(POST__raw);
