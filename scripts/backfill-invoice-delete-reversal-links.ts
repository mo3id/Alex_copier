/**
 * Backfill: link the refunds that invoice deletes already posted to the
 * receipts they refunded.
 *
 * Deleting a sales invoice whose money came in through a customer-level receipt
 * posts a payment voucher «عكس تحصيل فاتورة <الفاتورة> — حذف الفاتورة». Until
 * the fix in this release that voucher carried no link to the receipt, so the
 * receipt kept reading «ساري» on the voucher screen and the cash position
 * counted both halves as live money: 100 in and 100 out while the box was back
 * at zero. The code path now links them; this script marks the rows that were
 * written before it.
 *
 * DRY RUN BY DEFAULT: it prints what it would mark and writes nothing.
 * Pass --apply to write. Nothing runs against production without the owner's
 * go-ahead on the dry-run report.
 *
 *   npx tsx scripts/backfill-invoice-delete-reversal-links.ts
 *   npx tsx scripts/backfill-invoice-delete-reversal-links.ts --apply
 *
 * What it will NOT touch, by rule:
 *  - a receipt whose amount is not exactly the refunded amount (that refund
 *    took only part of it, and the rest is still live money);
 *  - a receipt that already has a reversal pointing at it;
 *  - a refund that already points at a receipt;
 *  - a refund whose invoice still exists (that is not the delete path);
 *  - a refund with more than one candidate receipt (ambiguous: report, do not
 *    guess).
 */

import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const APPLY = process.argv.includes("--apply");
const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const DELETE_REFUND = "— حذف الفاتورة";
const REFUND_PREFIX = "عكس تحصيل فاتورة ";

type Candidate = {
  refund: { id: string; voucherNumber: string; amount: number; transactionDate: Date; companyId: string | null; customerId: string | null; description: string };
  invoiceRef: string;
  receipt: { id: string; voucherNumber: string; amount: number; transactionDate: Date; customerPaymentId: string | null } | null;
  verdict: "LINK" | "SKIP";
  reason: string;
};

const money = (value: number) => value.toFixed(2);
const day = (date: Date) => date.toISOString().slice(0, 10);

async function main() {
  const refunds = await prisma.treasuryTransaction.findMany({
    where: {
      voucherType: "PAYMENT",
      direction: "OUT",
      partyType: "CUSTOMER",
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      description: { contains: DELETE_REFUND },
      createdBy: { not: null },
    },
    orderBy: [{ transactionDate: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, voucherNumber: true, amount: true, transactionDate: true,
      companyId: true, customerId: true, description: true,
    },
  });

  const candidates: Candidate[] = [];

  for (const refund of refunds) {
    const description = refund.description ?? "";
    const invoiceRef = description.startsWith(REFUND_PREFIX)
      ? description.slice(REFUND_PREFIX.length).replace(DELETE_REFUND, "").trim()
      : "";

    const base = { refund: { ...refund, amount: Number(refund.amount), description }, invoiceRef };

    if (!invoiceRef) {
      candidates.push({ ...base, receipt: null, verdict: "SKIP", reason: "الوصف مش على صيغة مسار حذف الفاتورة" });
      continue;
    }

    // The delete path is the only writer of this description, and it names the
    // invoice it deleted. If that invoice still exists, this is not that path.
    const invoiceAlive = await prisma.salesOrder.findFirst({
      where: { OR: [{ invoiceNumber: invoiceRef }, { id: invoiceRef }] },
      select: { id: true },
    });
    if (invoiceAlive) {
      candidates.push({ ...base, receipt: null, verdict: "SKIP", reason: `الفاتورة ${invoiceRef} لسه موجودة` });
      continue;
    }

    const matches = await prisma.treasuryTransaction.findMany({
      where: {
        customerId: refund.customerId,
        ...(refund.companyId ? { companyId: refund.companyId } : {}),
        voucherType: "RECEIPT",
        partyType: "CUSTOMER",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
        customerPaymentId: { not: null },
        amount: { gte: Number(refund.amount) - 0.01, lte: Number(refund.amount) + 0.01 },
      },
      orderBy: { transactionDate: "desc" },
      select: { id: true, voucherNumber: true, amount: true, transactionDate: true, customerPaymentId: true, description: true },
    });

    // A receipt that already has a reversal pointing at it is marked correctly,
    // so it is not a candidate at all — that is what removes a voucher the new
    // code path wrote from this list.
    const alreadyMarked = new Set(
      (
        await prisma.treasuryTransaction.findMany({
          where: { reversedTransactionId: { in: matches.map((match) => match.id) } },
          select: { reversedTransactionId: true },
        })
      ).map((row) => row.reversedTransactionId as string),
    );
    const liveMatches = matches.filter((match) => !alreadyMarked.has(match.id));

    if (liveMatches.length === 0) {
      candidates.push({ ...base, receipt: null, verdict: "SKIP", reason: "مفيش سند قبض ساري بنفس المبلغ والعميل والشركة (المرشّحون كلهم متعلّمين معكوسين بالفعل)" });
      continue;
    }
    if (liveMatches.length > 1) {
      candidates.push({
        ...base,
        receipt: { ...liveMatches[0], amount: Number(liveMatches[0].amount) },
        verdict: "SKIP",
        reason:
          `أكتر من سند مرشّح (${liveMatches.length}): ` +
          liveMatches
            .map((m) => `${m.voucherNumber} بتاريخ ${day(m.transactionDate)} — ${m.description ?? ""}`)
            .join("  ||  "),
      });
      continue;
    }

    const receipt = liveMatches[0];

    candidates.push({
      ...base,
      receipt: { ...receipt, amount: Number(receipt.amount) },
      verdict: "LINK",
      reason: "سند قبض ساري بنفس المبلغ والعميل والشركة، والفاتورة محذوفة",
    });
  }

  const toLink = candidates.filter((candidate) => candidate.verdict === "LINK");
  const skipped = candidates.filter((candidate) => candidate.verdict === "SKIP");

  console.log(`\n${APPLY ? "APPLY" : "DRY RUN"} — backfill invoice-delete reversal links\n`);
  console.log(`refund vouchers found: ${refunds.length}`);
  console.log(`would be linked:      ${toLink.length}`);
  console.log(`skipped:              ${skipped.length}\n`);

  for (const candidate of toLink) {
    console.log(
      `LINK  refund ${candidate.refund.voucherNumber} (${money(candidate.refund.amount)}) ${day(candidate.refund.transactionDate)}` +
        `  ←  receipt ${candidate.receipt?.voucherNumber} (${money(candidate.receipt?.amount ?? 0)})` +
        `  | customer ${candidate.refund.customerId} | company ${candidate.refund.companyId ?? "—"} | invoice ${candidate.invoiceRef}`,
    );
  }
  for (const candidate of skipped) {
    console.log(
      `SKIP  refund ${candidate.refund.voucherNumber} (${money(candidate.refund.amount)}) ${day(candidate.refund.transactionDate)}` +
        `  | customer ${candidate.refund.customerId} | company ${candidate.refund.companyId ?? "—"} | ${candidate.reason}`,
    );
  }

  if (!APPLY) {
    console.log("\nNothing was written. Re-run with --apply after the owner approves this report.");
    return;
  }

  for (const candidate of toLink) {
    await prisma.treasuryTransaction.update({
      where: { id: candidate.refund.id },
      data: { reversedTransactionId: candidate.receipt!.id },
    });
  }
  console.log(`\nLinked ${toLink.length} refund voucher(s).`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
