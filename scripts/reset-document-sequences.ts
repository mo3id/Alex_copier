/**
 * Put the document-number series back to their pre-test values.
 *
 * Decision (22/12/2026, 07:50): the client's first real invoice must be
 * SO-2026-000032, not SO-2026-000041. The test run consumed 32–40 and every
 * document that used them was deleted, so those numbers exist nowhere except in
 * the counter. Leaving the counter at 40 hands the client a tax invoice series
 * with a hole in it, and an auditor asks about holes.
 *
 * The safety rule the owner set: never start from a number that a real document
 * already uses. So each target is `max(pre-test value, highest real document in
 * the table)`. If a document with that number survived, the series moves past it
 * instead of colliding with it.
 *
 * Dry run by default. `--apply` writes, inside one transaction, and prints the
 * before/after table either way.
 *
 *   npx tsx --env-file=.env scripts/reset-document-sequences.ts
 *   npx tsx --env-file=.env scripts/reset-document-sequences.ts --apply
 */
import { prisma } from "@/lib/prisma";

const YEAR = 2026;

/** What the series read before the test run started. */
const PRE_TEST_LAST_NUMBER: Record<string, number> = {
  SALE: 31,
  RETURN: 7,
  PURCHASE: 2,
  CONTRACT: 0,
  SERVICE_REQUEST: 0,
};

interface SeriesRow {
  documentType: string;
  year: number;
  current: number;
  highestReal: number;
  highestRealDocument: string | null;
  target: number;
  next: string;
}

const PREFIX: Record<string, string> = {
  SALE: "SO",
  RETURN: "RET",
  PURCHASE: "PO",
  CONTRACT: "CTR",
  SERVICE_REQUEST: "SR",
  SETTLEMENT: "STL",
};

function numberFrom(documentNumber: string | null | undefined): number {
  if (!documentNumber) return 0;
  const match = /(\d+)\s*$/.exec(documentNumber);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function highestReal(baseType: string, year: number, scope?: string | null) {
  const prefix = PREFIX[baseType] ?? baseType;
  const startsWith = `${prefix}-${year}-`;
  switch (baseType) {
    case "SALE": {
      const rows = await prisma.salesOrder.findMany({
        where: { invoiceNumber: { startsWith } },
        select: { invoiceNumber: true },
      });
      return pickHighest(rows.map((row) => row.invoiceNumber));
    }
    case "RETURN": {
      const rows = await prisma.returnTransaction.findMany({
        where: { returnNumber: { startsWith } },
        select: { returnNumber: true },
      });
      return pickHighest(rows.map((row) => row.returnNumber));
    }
    case "PURCHASE": {
      const rows = await prisma.purchaseOrder.findMany({
        where: {
          orderNumber: { startsWith },
          ...(scope ? { companyId: scope } : {}),
        },
        select: { orderNumber: true },
      });
      return pickHighest(rows.map((row) => row.orderNumber));
    }
    case "CONTRACT": {
      const rows = await prisma.contract.findMany({
        where: { contractNumber: { startsWith } },
        select: { contractNumber: true },
      });
      return pickHighest(rows.map((row) => row.contractNumber));
    }
    case "SERVICE_REQUEST": {
      const rows = await prisma.serviceRequest.findMany({
        where: { requestNumber: { startsWith } },
        select: { requestNumber: true },
      });
      return pickHighest(rows.map((row) => row.requestNumber));
    }
    default:
      return { highest: 0, document: null as string | null };
  }
}

function pickHighest(values: (string | null)[]) {
  let highest = 0;
  let document: string | null = null;
  for (const value of values) {
    const parsed = numberFrom(value);
    if (parsed > highest) {
      highest = parsed;
      document = value;
    }
  }
  return { highest, document };
}

async function main() {
  const apply = process.argv.includes("--apply");
  // `--only SALE,RETURN,PURCHASE:company3` limits the run to the series named.
  // The owner's decision covers exactly the five series the test consumed; a
  // purchase counter another company never spent must not be lowered, because a
  // number printed on paper outside the system cannot be handed out again.
  const onlyArg = process.argv.find((arg) => arg.startsWith("--only"));
  const onlyList = onlyArg
    ? (onlyArg.includes("=") ? onlyArg.split("=")[1] : process.argv[process.argv.indexOf(onlyArg) + 1] ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean)
    : null;
  const sequences = await prisma.documentSequence.findMany({ orderBy: [{ documentType: "asc" }, { year: "asc" }] });

  const rows: SeriesRow[] = [];
  for (const sequence of sequences) {
    const [baseType, scope] = sequence.documentType.split(":");
    if (!(baseType in PRE_TEST_LAST_NUMBER)) continue;
    if (onlyList && !onlyList.includes(sequence.documentType)) continue;
    if (sequence.year !== YEAR) continue;
    const real = await highestReal(baseType, sequence.year, scope);
    const preTest = PRE_TEST_LAST_NUMBER[baseType];
    const target = Math.max(preTest, real.highest);
    rows.push({
      documentType: sequence.documentType,
      year: sequence.year,
      current: sequence.lastNumber,
      highestReal: real.highest,
      highestRealDocument: real.document,
      target,
      next: `${PREFIX[baseType]}-${sequence.year}-${String(target + 1).padStart(baseType === "CONTRACT" ? 4 : 6, "0")}`,
    });
  }

  if (rows.length === 0) {
    console.log("مفيش مسلسلات لسنة 2026 — مفيش حاجة تتغير.");
    return;
  }

  console.log("المسلسل | السنة | الحالي | أعلى مستند حقيقي | الهدف | المستند الجاي");
  console.log("---|---|---|---|---|---");
  for (const row of rows) {
    console.log(
      `${row.documentType} | ${row.year} | ${row.current} | ${row.highestReal}${row.highestRealDocument ? ` (${row.highestRealDocument})` : ""} | ${row.target} | ${row.next}`,
    );
  }

  if (!apply) {
    console.log("\nتجربة فقط — مفيش أي تغيير. أضف --apply للتنفيذ.");
    return;
  }

  await prisma.$transaction(async (tx) => {
    for (const row of rows) {
      await tx.documentSequence.update({
        where: { documentType_year: { documentType: row.documentType, year: row.year } },
        data: { lastNumber: row.target },
      });
    }
  });
  console.log("\nاتنفذ: المسلسلات اتظبطت. أي مستند جديد بياخد الرقم اللي في العمود الأخير.");
}

main()
  .catch((error) => {
    console.error("فشل ضبط المسلسلات:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
