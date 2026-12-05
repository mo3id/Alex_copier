import { postTreasuryTransaction, reverseTreasuryTransaction, type PrismaTx } from "@/lib/treasury";
import { displayOrderReference } from "@/lib/order-reference";

async function findCompanyTreasuryId(tx: PrismaTx, companyId: string, preferredId?: string | null): Promise<string | null> {
  if (typeof tx.treasury?.findFirst !== "function") return null;
  if (preferredId && typeof tx.treasury.findUnique === "function") {
    const t = await tx.treasury.findUnique({ where: { id: preferredId }, select: { id: true, companyId: true, isActive: true } });
    if (t && t.isActive && (!t.companyId || t.companyId === companyId)) return t.id;
  }
  const found = await tx.treasury.findFirst({
    where: { companyId, isActive: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  return found?.id ?? null;
}

export async function postSaleReceiptToTreasury(
  tx: PrismaTx,
  input: {
    companyId: string;
    customerId: string;
    orderId: string;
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
    companyId: input.companyId,
    treasuryId,
    direction: "IN",
    voucherType: "RECEIPT",
    amount: input.amount,
    transactionDate: input.transactionDate,
    description: `تحصيل فاتورة مبيعات ${displayOrderReference(input.orderId, "SO")}`,
    partyType: "CUSTOMER",
    customerId: input.customerId,
    createdBy: input.actorId,
    skipSideEffects: true,
  });
}

export async function reverseSaleTreasuryReceipts(
  tx: PrismaTx,
  input: { companyId: string; customerId: string; orderId: string; actorId: string; reason: string },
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
        // Older receipts stored the raw sale id in their description.
        { description: { contains: `[${input.orderId}]` } },
      ],
    },
    select: { id: true },
  });
  if (!Array.isArray(linked) || linked.length === 0) return;
  for (const row of linked) {
    await reverseTreasuryTransaction(tx, row.id, input.actorId, input.reason);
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
  },
) {
  if (!(input.amount > 0)) return null;
  const treasuryId = await findCompanyTreasuryId(tx, input.companyId);
  if (!treasuryId) return null;

  return postTreasuryTransaction(tx, {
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
    allowNegativeOverride: true,
  });
}
