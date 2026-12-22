import { resolveAccountId } from "@/lib/accounting/journal";
import { prisma } from "@/lib/prisma";

type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
import { saleJournalSplit } from "@/lib/sales-journal-split";

type JournalLine = { accountId: string; debit?: number; credit?: number };

/**
 * Every entry a sales invoice can leave in the ledger.
 *
 * The standing entry and the reversals posted for it are one family: a rebuild
 * or a delete has to read the net of the whole family, never each standing
 * entry on its own. Reversing per entry is what made a second edit and a delete
 * reverse the same original twice (a 150 invoice left 600 of revenue behind).
 * The purchase invoice already works this way — see `purchase-journal.ts`.
 */
export const SALES_JE_REF = "SALES_ORDER";
export const SALES_JE_LEGACY_REF = "SalesOrder";
export const SALES_JE_EDIT_REVERSAL = "SALES_ORDER_EDIT_REVERSAL";
export const SALES_JE_REVERSAL = "SALES_ORDER_REVERSAL";
export const SALES_JE_FAMILY = [
  SALES_JE_REF,
  SALES_JE_LEGACY_REF,
  SALES_JE_EDIT_REVERSAL,
  SALES_JE_REVERSAL,
];

/**
 * The ledger entry for one sale invoice: the money that actually arrived, the
 * goods taken in trade, what is still owed, revenue, output VAT and the cost of
 * what left the warehouse.
 *
 * Creating and editing an invoice both go through here, so an edit cannot leave
 * the books describing the previous version of the invoice.
 */
export async function buildSaleJournalLines(
  tx: PrismaTx,
  input: {
    companyId: string;
    total: number;
    taxable: number;
    tradeInValue?: number | null;
    paymentMethod: string;
    cashUpfront?: number | null;
    items: { productId: string; quantity: number }[];
    costById: Map<string, number>;
  },
): Promise<JournalLine[]> {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const taxAmount = round2(input.total - input.taxable);
  const { cashPortion, receivablePortion, tradeInValue } = saleJournalSplit({
    total: input.total,
    tradeInValue: input.tradeInValue,
    paymentMethod: input.paymentMethod,
    cashUpfront: input.cashUpfront,
  });

  const lines: JournalLine[] = [];
  if (cashPortion > 0) {
    lines.push({ accountId: await resolveAccountId(tx, input.companyId, "CASH"), debit: cashPortion });
  }
  if (tradeInValue > 0) {
    lines.push({ accountId: await resolveAccountId(tx, input.companyId, "INVENTORY"), debit: tradeInValue });
  }
  if (receivablePortion > 0) {
    lines.push({ accountId: await resolveAccountId(tx, input.companyId, "CUSTOMER_RECEIVABLE"), debit: receivablePortion });
  }
  lines.push({
    accountId: await resolveAccountId(tx, input.companyId, "SALES_REVENUE"),
    credit: round2(input.total - taxAmount),
  });
  if (taxAmount > 0) {
    lines.push({ accountId: await resolveAccountId(tx, input.companyId, "VAT_OUTPUT"), credit: taxAmount });
  }

  const cogsTotal = round2(
    input.items.reduce(
      (sum, it) => sum + (input.costById.get(it.productId) ?? 0) * Number(it.quantity ?? 0),
      0
    )
  );
  if (cogsTotal > 0) {
    lines.push({ accountId: await resolveAccountId(tx, input.companyId, "COGS"), debit: cogsTotal });
    lines.push({ accountId: await resolveAccountId(tx, input.companyId, "INVENTORY"), credit: cogsTotal });
  }
  return lines;
}

/**
 * The mirror of an existing entry: same accounts, debit and credit swapped.
 *
 * Correcting a posted entry is done by reversing it with its reason written on
 * the reversal, never by deleting it — the journal has to keep showing what was
 * booked before the correction and why it changed.
 */
export function reverseJournalLines(
  items: { accountId: string; debit?: unknown; credit?: unknown }[]
): JournalLine[] {
  return items.map((line) => ({
    accountId: line.accountId,
    debit: Number(line.credit) || 0,
    credit: Number(line.debit) || 0,
  }));
}
