import { postJournalEntry } from "@/lib/accounting/journal";
import { prisma } from "@/lib/prisma";

type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Close out whatever an existing document's entries still say, without deleting
 * them.
 *
 * A rebuild used to delete the old entry and post a new one, which erased the
 * fact that anything had ever been booked. Here the entries are read, their net
 * per account is reversed with one entry that carries the reason, and the caller
 * posts the corrected entry on top. The journal keeps the whole story, and the
 * net on every account is exactly what the corrected entry says.
 *
 * Reversing the net (not each entry in turn) is what makes repeated edits safe:
 * reversing the same original twice would double it.
 */
export async function closeOutJournalEntries(
  tx: PrismaTx,
  input: {
    referenceTypes: string[];
    referenceId: string;
    companyId: string;
    reason: string;
    reversalReferenceType: string;
  },
): Promise<boolean> {
  if (typeof tx.journalEntry?.findMany !== "function") return false;
  const entries = await tx.journalEntry.findMany({
    where: { referenceType: { in: input.referenceTypes }, referenceId: input.referenceId },
    include: { items: true },
  });
  if (entries.length === 0) return false;

  const net = new Map<string, number>();
  for (const entry of entries) {
    for (const line of entry.items) {
      const amount = (Number(line.debit) || 0) - (Number(line.credit) || 0);
      net.set(line.accountId, (net.get(line.accountId) ?? 0) + amount);
    }
  }
  const lines = [...net.entries()]
    .map(([accountId, amount]) => ({ accountId, amount: Math.round(amount * 100) / 100 }))
    .filter((line) => line.amount !== 0)
    .map((line) =>
      line.amount > 0
        ? { accountId: line.accountId, debit: 0, credit: line.amount }
        : { accountId: line.accountId, debit: -line.amount, credit: 0 }
    );
  if (lines.length === 0) return false;

  await postJournalEntry(tx, {
    companyId: input.companyId,
    date: new Date(),
    description: input.reason,
    referenceType: input.reversalReferenceType,
    referenceId: input.referenceId,
    lines,
  });
  return true;
}
