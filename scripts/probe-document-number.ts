/**
 * Ask the system what the next document number would be — without using it.
 *
 * Allocating a real number to check the counter spends it: a test invoice would
 * take SO-2026-000032 and the client's first real invoice would come out as 33.
 * This takes a number inside a transaction and rolls the transaction back, so
 * the answer is the live one and the counter is untouched.
 *
 *   npx tsx --env-file=.env scripts/probe-document-number.ts SALE
 */
import { prisma } from "@/lib/prisma";
import { nextDocumentNumber, type DocumentNumberType } from "@/lib/document-number";

class Rollback extends Error {
  constructor(readonly value: string) {
    super("rollback");
  }
}

async function main() {
  const type = (process.argv[2] ?? "SALE") as DocumentNumberType;
  try {
    await prisma.$transaction(async (tx) => {
      const number = await nextDocumentNumber(tx as never, type, new Date());
      throw new Rollback(number);
    });
  } catch (error) {
    if (error instanceof Rollback) {
      console.log(`${type} → ${error.value}  (اترجعت المعاملة، العداد زي ما هو)`);
      return;
    }
    throw error;
  }
}

main()
  .catch((error) => {
    console.error("فشل:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
