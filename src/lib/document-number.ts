import type { PrismaTx } from "@/lib/treasury";

export type DocumentNumberType = "RETURN" | "SETTLEMENT" | "PURCHASE" | "SERVICE_REQUEST";

const PREFIX: Record<DocumentNumberType, string> = { RETURN: "RET", SETTLEMENT: "STL", PURCHASE: "PO", SERVICE_REQUEST: "SR" };

/** Allocate a year-scoped document number while holding a transaction-scoped
 * PostgreSQL lock for this document type (and company, when `scope` is given). */
export async function nextDocumentNumber(
  tx: PrismaTx,
  type: DocumentNumberType,
  date = new Date(),
  scope?: string,
): Promise<string> {
  const year = date.getFullYear();
  const documentType = scope ? `${type}:${scope}` : type;
  const key = `document-sequence:${documentType}:${year}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;

  const sequence = await tx.documentSequence.upsert({
    where: { documentType_year: { documentType, year } },
    create: { documentType, year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  return `${PREFIX[type]}-${year}-${String(sequence.lastNumber).padStart(6, "0")}`;
}
