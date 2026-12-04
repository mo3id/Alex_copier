import type { PrismaTx } from "@/lib/treasury";

export type DocumentNumberType = "RETURN" | "SETTLEMENT";

/** Allocate a globally unique, year-scoped document number while holding a
 * transaction-scoped PostgreSQL lock for this document type and year. */
export async function nextDocumentNumber(
  tx: PrismaTx,
  type: DocumentNumberType,
  date = new Date(),
): Promise<string> {
  const year = date.getFullYear();
  const key = `document-sequence:${type}:${year}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;

  const sequence = await tx.documentSequence.upsert({
    where: { documentType_year: { documentType: type, year } },
    create: { documentType: type, year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  const prefix = type === "RETURN" ? "RET" : "STL";
  return `${prefix}-${year}-${String(sequence.lastNumber).padStart(6, "0")}`;
}
