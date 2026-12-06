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
      update: { lastNumber: { increment: number } };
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

  if (tx.documentSequence && typeof tx.documentSequence.upsert === "function") {
    const existingSeq =
      typeof tx.documentSequence.findUnique === "function"
        ? await tx.documentSequence.findUnique({
            where: { documentType_year: { documentType: "CONTRACT", year } },
            select: { lastNumber: true },
          })
        : null;
    if (!existingSeq) {
      const latest = await tx.contract.findFirst({
        where: { contractNumber: { startsWith: base } },
        orderBy: { contractNumber: "desc" },
        select: { contractNumber: true },
      });
      let start = 1;
      if (latest?.contractNumber) {
        const parsed = Number.parseInt(latest.contractNumber.slice(base.length), 10);
        if (Number.isFinite(parsed) && parsed >= 1) start = parsed + 1;
      }
      const seqRow = await tx.documentSequence.upsert({
        where: { documentType_year: { documentType: "CONTRACT", year } },
        create: { documentType: "CONTRACT", year, lastNumber: start },
        update: { lastNumber: { increment: 1 } },
        select: { lastNumber: true },
      });
      return `${base}${String(seqRow.lastNumber).padStart(4, "0")}`;
    }
    const seqRow = await tx.documentSequence.upsert({
      where: { documentType_year: { documentType: "CONTRACT", year } },
      create: { documentType: "CONTRACT", year, lastNumber: 1 },
      update: { lastNumber: { increment: 1 } },
      select: { lastNumber: true },
    });
    return `${base}${String(seqRow.lastNumber).padStart(4, "0")}`;
  }

  const latest = await tx.contract.findFirst({
    where: { contractNumber: { startsWith: base } },
    orderBy: { contractNumber: "desc" },
    select: { contractNumber: true },
  });
  let seq = 1;
  if (latest?.contractNumber) {
    const parsed = Number.parseInt(latest.contractNumber.slice(base.length), 10);
    if (Number.isFinite(parsed) && parsed >= 1) seq = parsed + 1;
  }
  return `${base}${String(seq).padStart(4, "0")}`;
}
