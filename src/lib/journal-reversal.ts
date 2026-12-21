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
  const entries = (await tx.journalEntry.findMany({
    where: { referenceType: { in: input.referenceTypes }, referenceId: input.referenceId },
    include: { items: true },
  })) ?? [];
  if (entries.length === 0) return false;

  // A document can be booked in more than one company — an inter-company sale
  // posts the seller's invoice here and the buyer's order there — so each
  // company's share is reversed inside its own books. Posting every line under
  // the caller's company put a reversal where no entry existed and left the
  // other company's entry standing.
  const byCompany = new Map<string, Map<string, number>>();
  for (const entry of entries) {
    const company = entry.companyId || input.companyId;
    const net = byCompany.get(company) ?? new Map<string, number>();
    for (const line of entry.items) {
      const amount = (Number(line.debit) || 0) - (Number(line.credit) || 0);
      net.set(line.accountId, (net.get(line.accountId) ?? 0) + amount);
    }
    byCompany.set(company, net);
  }

  let posted = false;
  for (const [companyId, net] of byCompany) {
    if (!companyId) continue;
    const lines = [...net.entries()]
      .map(([accountId, amount]) => ({ accountId, amount: Math.round(amount * 100) / 100 }))
      .filter((line) => line.amount !== 0)
      .map((line) =>
        line.amount > 0
          ? { accountId: line.accountId, debit: 0, credit: line.amount }
          : { accountId: line.accountId, debit: -line.amount, credit: 0 }
      );
    if (lines.length === 0) continue;
    await postJournalEntry(tx, {
      companyId,
      date: new Date(),
      description: input.reason,
      referenceType: input.reversalReferenceType,
      referenceId: input.referenceId,
      lines,
    });
    posted = true;
  }
  return posted;
}

/**
 * Reverse one entry by its id, keeping the entry.
 *
 * Some callers hold entry ids rather than a document reference (payroll keeps
 * the accrual entries it posted). This closes such an entry out the same way the
 * reference-based helper does: one reversal entry carrying the reason, and the
 * original stays in the ledger.
 */
export async function reverseJournalEntryById(
  tx: PrismaTx,
  entryId: string,
  input: { reason: string; reversalReferenceType: string },
): Promise<boolean> {
  if (typeof tx.journalEntry?.findMany !== "function") return false;
  const entry = await tx.journalEntry.findFirst({ where: { id: entryId }, include: { items: true } });
  if (!entry?.items) return false;
  if (!entry) return false;
  const lines = entry.items
    .map((line) => ({
      accountId: line.accountId,
      amount: Math.round(((Number(line.debit) || 0) - (Number(line.credit) || 0)) * 100) / 100,
    }))
    .filter((line) => line.amount !== 0)
    .map((line) =>
      line.amount > 0
        ? { accountId: line.accountId, debit: 0, credit: line.amount }
        : { accountId: line.accountId, debit: -line.amount, credit: 0 },
    );
  if (lines.length === 0) return false;
  await postJournalEntry(tx, {
    companyId: entry.companyId,
    date: new Date(),
    description: input.reason,
    referenceType: input.reversalReferenceType,
    referenceId: entryId,
    lines,
  });
  return true;
}
