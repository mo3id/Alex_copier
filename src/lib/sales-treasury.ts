type OverdraftAcceptanceInput = {
  confirmInsufficientBalance?: boolean;
  insufficientBalanceReason?: string;
};

import { postTreasuryTransaction, requireCompanyTreasury, reverseTreasuryTransaction, TreasuryError, type PrismaTx } from "@/lib/treasury";
import { displayOrderReference } from "@/lib/order-reference";

async function findCompanyTreasuryId(tx: PrismaTx, companyId: string, preferredId?: string | null): Promise<string | null> {
  if (typeof tx.treasury?.findFirst !== "function") return null;
  const treasury = await requireCompanyTreasury(tx, companyId, preferredId);
  return treasury.id;
}

export async function postSaleReceiptToTreasury(
  tx: PrismaTx,
  input: {
    companyId: string;
    customerId: string;
    orderId: string;
  /** The sequential invoice number, when the order has one. */
  invoiceNumber?: string | null;
    amount: number;
    transactionDate: Date;
    actorId: string;
    treasuryId?: string | null;
  },
) {
  if (!(input.amount > 0)) return null;
  const treasuryId = await findCompanyTreasuryId(tx, input.companyId, input.treasuryId);
  if (!treasuryId) return null;

  return postTreasuryTransaction(tx, {
    accounting: "skip",
    companyId: input.companyId,
    treasuryId,
    direction: "IN",
    voucherType: "RECEIPT",
    amount: input.amount,
    transactionDate: input.transactionDate,
    description: `تحصيل فاتورة مبيعات ${input.invoiceNumber || displayOrderReference(input.orderId, "SO")}`,
    partyType: "CUSTOMER",
    customerId: input.customerId,
    createdBy: input.actorId,
    skipSideEffects: true,
  });
}

export async function reverseSaleTreasuryReceipts(
  tx: PrismaTx,
  input: {
    companyId: string;
    customerId: string;
    orderId: string;
    /** The sequential invoice number the receipts were written with. */
    invoiceNumber?: string | null;
    actorId: string;
    reason: string;
  },
) {
  if (typeof tx.treasuryTransaction?.findMany !== "function") return;
  const linked = await tx.treasuryTransaction.findMany({
    where: {
      companyId: input.companyId,
      customerId: input.customerId,
      partyType: "CUSTOMER",
      voucherType: "RECEIPT",
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      OR: [
        { description: { contains: displayOrderReference(input.orderId, "SO") } },
        // Receipts written after invoices got numbers name the invoice.
        ...(input.invoiceNumber ? [{ description: { contains: input.invoiceNumber } }] : []),
        // Older receipts stored the raw sale id in their description.
        { description: { contains: `[${input.orderId}]` } },
      ],
    },
    select: { id: true },
  });
  if (!Array.isArray(linked) || linked.length === 0) return;
  for (const row of linked) {
    try {
      // The invoice's own entry is being reversed by the caller and it already
      // carries the cash leg of a paid invoice, so the receipt's reversal moves
      // the box back without posting a second receivable/cash entry.
      await reverseTreasuryTransaction(tx, row.id, input.actorId, input.reason, { skipOwnEntry: true });
    } catch (err) {
      if (err instanceof TreasuryError && err.code === "ALREADY_REVERSED") continue;
      throw err;
    }
  }
}

export async function postSaleReturnRefundToTreasury(
  tx: PrismaTx,
  input: {
    companyId: string;
    customerId: string;
    orderId: string;
    returnId: string;
    returnNumber?: string | null;
    amount: number;
    actorId: string;
    overdraft?: OverdraftAcceptanceInput;
},
) {
  if (!(input.amount > 0)) return null;
  const treasuryId = await findCompanyTreasuryId(tx, input.companyId);
  if (!treasuryId) return null;

  return postTreasuryTransaction(tx, {
    accounting: "skip",
    companyId: input.companyId,
    treasuryId,
    direction: "OUT",
    voucherType: "PAYMENT",
    amount: input.amount,
    transactionDate: new Date(),
    description: `رد قيمة مرتجع مبيعات ${displayOrderReference(input.orderId, "SO")} (${input.returnNumber || input.returnId})`,
    partyType: "CUSTOMER",
    customerId: input.customerId,
    createdBy: input.actorId,
    skipSideEffects: true,
    ...(input.overdraft || {}),
  });
}
