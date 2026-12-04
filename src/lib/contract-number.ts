// Sequential contract numbers: CTR-2026-0001 (T10).
// Older rows use a timestamp (CTR-1796373924865). They never match the yearly
// prefix, so the sequence starts clean and old numbers stay valid.

interface NumberTx {
  $executeRaw?: (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
  contract: {
    findFirst: (args: unknown) => Promise<{ contractNumber: string } | null>;
  };
}

export async function nextContractNumber(tx: NumberTx, date: Date = new Date()): Promise<string> {
  const year = date.getFullYear();
  const base = `CTR-${year}-`;
  if (typeof tx.$executeRaw === "function") {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`contract-number:${year}`})::bigint)`;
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
