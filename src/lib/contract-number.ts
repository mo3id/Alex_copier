// Sequential contract numbers: CTR-2026-0001 (T10).
// Uses DocumentSequence when available so deleted contract numbers are never reused.

interface NumberTx {
  $executeRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  contract: {
    findFirst: (args: unknown) => Promise<{ contractNumber: string } | null>;
  };
  documentSequence?: {
    findUnique: (args: { where: { documentType_year: { documentType: string; year: number } }; select: { lastNumber: true } }) => Promise<{ lastNumber: number } | null>;
    upsert: (args: {
      where: { documentType_year: { documentType: string; year: number } };
      create: { documentType: string; year: number; lastNumber: number };
      update: { lastNumber: number };
      select: { lastNumber: true };
    }) => Promise<{ lastNumber: number }>;
  };
}

export async function nextContractNumber(tx: NumberTx, date: Date = new Date()): Promise<string> {
  const year = date.getFullYear();
  const base = `CTR-${year}-`;
  if (typeof tx.$executeRaw === "function") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`contract-number:${year}`})::bigint)`;
  }

  // The highest number that already exists for this year, read on every
  // allocation. The stored counter can lag behind it — a number typed by hand,
  // a contract imported, or a counter seeded before those rows existed — and a
  // counter that trusts only itself either hands out a duplicate or walks
  // backwards. Reading the book first means the number can only move forward.
  const latest = await tx.contract.findFirst({
    where: { contractNumber: { startsWith: base } },
    orderBy: { contractNumber: "desc" },
    select: { contractNumber: true },
  });
  let highest = 0;
  if (latest?.contractNumber) {
    const parsed = Number.parseInt(latest.contractNumber.slice(base.length), 10);
    if (Number.isFinite(parsed) && parsed > highest) highest = parsed;
  }

  if (tx.documentSequence && typeof tx.documentSequence.upsert === "function") {
    const existingSeq =
      typeof tx.documentSequence.findUnique === "function"
        ? await tx.documentSequence.findUnique({
            where: { documentType_year: { documentType: "CONTRACT", year } },
            select: { lastNumber: true },
          })
        : null;
    // Take whichever is further ahead, then move one step. Writing the absolute
    // value (not an increment) is what re-seeds a counter that fell behind.
    const next = Math.max(existingSeq?.lastNumber ?? 0, highest) + 1;
    const seqRow = await tx.documentSequence.upsert({
      where: { documentType_year: { documentType: "CONTRACT", year } },
      create: { documentType: "CONTRACT", year, lastNumber: next },
      update: { lastNumber: next },
      select: { lastNumber: true },
    });
    return `${base}${String(seqRow.lastNumber).padStart(4, "0")}`;
  }

  return `${base}${String(highest + 1).padStart(4, "0")}`;
}
