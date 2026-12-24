/**
 * Correct the inter-company entry whose invoice was deleted.
 *
 * JE-IC-MY1RFXX6D9CZFM-1 (company1, 1,000) was posted for the internal sale
 * IC-2026-12-24-MY1RFXS6MPL03J. The invoice row behind it was deleted, so the
 * entry stayed in the books with nothing to explain it. It is not deleted: a
 * correcting entry cancels its effect, both stay in the ledger, and the reason
 * is written on the correcting entry so an auditor can follow it.
 *
 * DRY RUN BY DEFAULT. `--apply` posts the correcting entry through the app's own
 * journal reversal (`reverseJournalEntryById`), which mirrors the original's net
 * per account and keeps the original where it is.
 *
 *   npx tsx scripts/fix-orphan-intercompany-entry.ts
 *   npx tsx scripts/fix-orphan-intercompany-entry.ts --apply
 */

import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { reverseJournalEntryById } from "../src/lib/journal-reversal";

const APPLY = process.argv.includes("--apply");
const ENTRY_NUMBER = "JE-IC-MY1RFXX6D9CZFM-1";
const REVERSAL_REFERENCE_TYPE = "INTERCOMPANY_ORPHAN_REVERSAL";

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const money = (value: number) => value.toFixed(2);

async function main() {
  const entry = await prisma.journalEntry.findFirst({
    where: { entryNumber: ENTRY_NUMBER },
    include: { items: { include: { account: { select: { code: true, name: true } } } } },
  });
  if (!entry) {
    console.log(`No entry ${ENTRY_NUMBER}. Nothing to do.`);
    return;
  }

  const totalDebit = entry.items.reduce((sum, line) => sum + (Number(line.debit) || 0), 0);
  const totalCredit = entry.items.reduce((sum, line) => sum + (Number(line.credit) || 0), 0);

  console.log(`${APPLY ? "APPLY" : "DRY RUN"} — orphan inter-company entry\n`);
  console.log(`${entry.entryNumber}  ${entry.date.toISOString().slice(0, 10)}  company ${entry.companyId}`);
  console.log(`reference: ${entry.referenceType} ${entry.referenceId}`);
  console.log(`description: ${entry.description}`);
  console.log(`debit ${money(totalDebit)} / credit ${money(totalCredit)}`);
  for (const line of entry.items) {
    console.log(`   ${line.account.code} ${line.account.name}: debit ${money(Number(line.debit) || 0)} credit ${money(Number(line.credit) || 0)}`);
  }

  // The document the entry points at must really be gone, or this is not the
  // orphan case and the script refuses.
  const document = await prisma.interCompanyInvoice.findUnique({ where: { id: entry.referenceId }, select: { id: true } });
  if (document) {
    console.log(`\nThe invoice ${entry.referenceId} still exists — this is not an orphan entry. Nothing written.`);
    return;
  }
  console.log("\nthe invoice it references no longer exists: confirmed orphan.");

  const existing = await prisma.journalEntry.findFirst({
    where: { referenceType: REVERSAL_REFERENCE_TYPE, referenceId: entry.id },
    select: { id: true, entryNumber: true },
  });
  if (existing) {
    console.log(`Already corrected by ${existing.entryNumber}. Nothing written.`);
    return;
  }

  if (!APPLY) {
    console.log("\nWould post one correcting entry: the same accounts, mirrored, 1,000 each, with the reason in its description.");
    console.log("Nothing was written. Re-run with --apply.");
    return;
  }

  const posted = await prisma.$transaction((tx) =>
    reverseJournalEntryById(tx as never, entry.id, {
      reason:
        `تصحيح قيد بيع داخلي بلا مستند: الفاتورة الداخلية ${entry.description.split("—").pop()?.trim() ?? entry.referenceId} ` +
        `اتحذفت والقيد ${entry.entryNumber} فضل في الدفاتر بمبلغ 1,000. القيد ده بيلغي أثره بالكامل (مدين/دائن معكوسين)، ` +
        `والقيد الأصلي باقي في الدفاتر للأثر والمراجعة.`,
      reversalReferenceType: REVERSAL_REFERENCE_TYPE,
    }),
  );
  console.log(posted ? "\nCorrecting entry posted." : "\nNothing posted (the helper found no lines to reverse).");

  const after = await prisma.journalEntry.findMany({
    where: { OR: [{ id: entry.id }, { referenceType: REVERSAL_REFERENCE_TYPE, referenceId: entry.id }] },
    include: { items: true },
  });
  const netByAccount = new Map<string, number>();
  for (const row of after) {
    for (const line of row.items) {
      const amount = (Number(line.debit) || 0) - (Number(line.credit) || 0);
      netByAccount.set(line.accountId, Math.round(((netByAccount.get(line.accountId) ?? 0) + amount) * 100) / 100);
    }
  }
  console.log("net per account after correction:");
  for (const [accountId, net] of netByAccount) console.log(`   ${accountId}: ${money(net)}`);
  console.log(`entries for this reference: ${after.length}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
