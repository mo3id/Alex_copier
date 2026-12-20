import type { PrismaTx } from "@/lib/treasury";

export type DocumentNumberType = "RETURN" | "SETTLEMENT" | "PURCHASE" | "SERVICE_REQUEST" | "SALE";

const PREFIX: Record<DocumentNumberType, string> = { RETURN: "RET", SETTLEMENT: "STL", PURCHASE: "PO", SERVICE_REQUEST: "SR", SALE: "SO" };

/** Allocate a year-scoped document number while holding a transaction-scoped
 * PostgreSQL lock for this document type (and company, when `scope` is given).
 *
 * `seedLastNumber` is only called the first time a scope gets a number in a
 * year: a company that already has orders keeps counting from its own highest
 * number instead of restarting at 1 and colliding with its own history. */
export async function nextDocumentNumber(
  tx: PrismaTx,
  type: DocumentNumberType,
  date = new Date(),
  scope?: string,
  seedLastNumber?: () => Promise<number>,
): Promise<string> {
  const year = date.getFullYear();
  const documentType = scope ? `${type}:${scope}` : type;
  const key = `document-sequence:${documentType}:${year}`;
  // A transaction client that cannot take the advisory lock (a test double, or
  // an older Prisma surface) still gets a number; the lock only serialises
  // concurrent allocators.
  if (typeof tx.$executeRaw === "function") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
  }

  // A scope that has never been used in this year starts from what its history
  // already holds. Everything else keeps the plain upsert path.
  if (seedLastNumber) {
    const existing = await tx.documentSequence.findUnique({
      where: { documentType_year: { documentType, year } },
      select: { lastNumber: true },
    });
    if (!existing) {
      const seed = await seedLastNumber();
      const created = await tx.documentSequence.create({
        data: { documentType, year, lastNumber: (Number.isFinite(seed) ? seed : 0) + 1 },
        select: { lastNumber: true },
      });
      return `${PREFIX[type]}-${year}-${String(created.lastNumber).padStart(6, "0")}`;
    }
  }

  const sequence = await tx.documentSequence.upsert({
    where: { documentType_year: { documentType, year } },
    create: { documentType, year, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { lastNumber: true },
  });
  return `${PREFIX[type]}-${year}-${String(sequence.lastNumber).padStart(6, "0")}`;
}
