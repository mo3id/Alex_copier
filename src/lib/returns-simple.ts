type OverdraftAcceptanceInput = {
  confirmInsufficientBalance?: boolean;
  insufficientBalanceReason?: string;
};

import type { prisma } from "@/lib/prisma";
import { postTreasuryTransaction, requireCompanyTreasury, reverseTreasuryTransaction } from "@/lib/treasury";
import { nextDocumentNumber } from "@/lib/document-number";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { resolveSalesReturnCost } from "@/lib/return-cost";

type PrismaTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export interface SimpleReturnEffects {
  id: string;
  returnNumber?: string | null;
  companyId: string;
  type: "SALE_RETURN" | "PURCHASE_RETURN";
  customerId: string | null;
  supplierId: string | null;
  productId: string;
  quantity: number;
  total: number;
  taxAmount?: number;
  warehouseId: string | null;
}

export const SIMPLE_RETURN_REF_PREFIX = "RET-";

export function isSimpleReturn(ret: {
  salesOrderId?: string | null;
  purchaseOrderId?: string | null;
}): boolean {
  return !ret.salesOrderId && !ret.purchaseOrderId;
}

async function resolveWarehouse(tx: PrismaTx, ret: SimpleReturnEffects): Promise<string> {
  if (ret.warehouseId) return ret.warehouseId;
  const warehouse = await tx.warehouse.findFirst({
    where: { companyId: ret.companyId, isMain: true },
    select: { id: true },
  });
  if (!warehouse) throw new Error("NO_WAREHOUSE");
  return warehouse.id;
}

/** Stock, cash, customer/supplier balance and settlement postings for a new-style return. */
export async function postSimpleReturnEffects(
  tx: PrismaTx,
  ret: SimpleReturnEffects,
  actorId: string,
  overdraft?: OverdraftAcceptanceInput,
): Promise<void> {
  const warehouseId = await resolveWarehouse(tx, ret);
  const isSale = ret.type === "SALE_RETURN";
  const ref = `${SIMPLE_RETURN_REF_PREFIX}${ret.id}`;

  if (isSale) {
    await tx.warehouseInventory.upsert({
      where: { warehouseId_productId: { warehouseId, productId: ret.productId } },
      update: { quantity: { increment: ret.quantity } },
      create: { warehouseId, productId: ret.productId, quantity: ret.quantity },
    });
  } else {
    const inv = await tx.warehouseInventory.findUnique({
      where: { warehouseId_productId: { warehouseId, productId: ret.productId } },
    });
    if (!inv || inv.quantity < ret.quantity) throw new Error("INSUFFICIENT_STOCK");
    await tx.warehouseInventory.update({
      where: { warehouseId_productId: { warehouseId, productId: ret.productId } },
      data: { quantity: inv.quantity - ret.quantity },
    });
  }

  await tx.stockMovement.create({
    data: {
      warehouseId,
      productId: ret.productId,
      quantity: ret.quantity,
      movementType: isSale ? "SALE_RETURN_IN" : "PURCHASE_RETURN_OUT",
      referenceId: ret.id,
      notes: `${isSale ? "مرتجع مبيعات" : "مرتجع مشتريات"} — ${ref}`,
    },
  });

  const customer = isSale && ret.customerId
    ? await tx.customer.findUnique({
        where: { id: ret.customerId },
        select: { remainingDebt: true },
      })
    : null;
  const refundToDebt = isSale && ret.customerId
    ? Number(Math.min(ret.total, Math.max(0, customer?.remainingDebt ?? 0)).toFixed(2))
    : 0;
  const cashAmount = isSale ? Number((ret.total - refundToDebt).toFixed(2)) : ret.total;

  let settlementNumber = ref;
  if (cashAmount > 0) {
    const cash = await tx.account.findFirst({
      where: { companyId: ret.companyId, code: "1001" },
      select: { id: true },
    });
    if (!cash) throw new Error("ACCOUNT_CHART_MISSING");
    await tx.account.update({
      where: { id: cash.id },
      data: { balance: isSale ? { decrement: cashAmount } : { increment: cashAmount } },
    });

    const treasury = await requireCompanyTreasury(tx, ret.companyId);
    settlementNumber = await nextDocumentNumber(tx, "SETTLEMENT");
    const settlement = await tx.settlement.create({
      data: {
        settlementNumber,
        returnTransactionId: ret.id,
        companyId: ret.companyId,
        customerId: isSale ? ret.customerId : null,
        amount: cashAmount,
        paymentMethod: "CASH",
        reason: `${isSale ? "مرتجع مبيعات" : "مرتجع مشتريات"} — ${ret.id}`,
        direction: isSale ? "SUBTRACTION" : "ADDITION",
        status: "VERIFIED",
        collectedBy: actorId,
        verifiedBy: actorId,
        treasuryId: treasury.id,
      },
    });

    await postTreasuryTransaction(tx, {
      accounting: "skip",
      companyId: ret.companyId,
      treasuryId: treasury.id,
      direction: isSale ? "OUT" : "IN",
      voucherType: isSale ? "PAYMENT" : "RECEIPT",
      amount: cashAmount,
      description: `${isSale ? "رد مبلغ مرتجع مبيعات" : "رد مبلغ مرتجع مشتريات"} (${ret.returnNumber || ref})`,
      partyType: "SETTLEMENT",
      settlementId: settlement.id,
      returnTransactionId: ret.id,
      createdBy: actorId,
      skipSideEffects: true,
      ...(overdraft || {}),
    });
  }

  if (isSale && ret.customerId && refundToDebt > 0) {
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: ret.customerId, companyId: ret.companyId } },
      update: { balance: { decrement: refundToDebt } },
      create: { customerId: ret.customerId, companyId: ret.companyId, balance: -refundToDebt },
    });
    await tx.customer.update({
      where: { id: ret.customerId },
      data: { remainingDebt: (customer?.remainingDebt ?? 0) - refundToDebt },
    });
  }

  if (!isSale && ret.supplierId) {
    await tx.supplierPayment.create({
      data: {
        supplierId: ret.supplierId,
        companyId: ret.companyId,
        amount: ret.total,
        paymentMethod: "CASH",
        docNumber: settlementNumber,
        notes: `مرتجع مشتريات — ${ret.id}`,
      },
    });
  }

  // The return and its entry land together: the sale's own split, reversed.
  {
    const tax = Number(ret.taxAmount ?? 0);
    const net = Number((ret.total - tax).toFixed(2));
    // The returned units come back to the warehouse at their cost, so the
    // inventory account and cost of goods sold move with them.
    const returnedCost = await (async () => {
      if (!isSale || !ret.productId) return 0;
      // A return with no invoice behind it has no posted cost to reverse, so it
      // uses the product's purchase price and records that as its basis. A
      // return that names an invoice goes through the invoice line instead.
      const basis = await resolveSalesReturnCost(tx as never, {
        companyId: ret.companyId,
        salesOrderId: null,
        productId: ret.productId,
        quantity: Number(ret.quantity ?? 0),
      });
      return Math.round(basis.unitCost * Number(ret.quantity ?? 0) * 100) / 100;
    })();
    const lines = isSale
      ? [
          { accountId: await resolveAccountId(tx, ret.companyId, "SALES_REVENUE"), debit: net },
          ...(tax > 0 ? [{ accountId: await resolveAccountId(tx, ret.companyId, "VAT_OUTPUT"), debit: tax }] : []),
          ...(refundToDebt > 0
            ? [{ accountId: await resolveAccountId(tx, ret.companyId, "CUSTOMER_RECEIVABLE"), credit: refundToDebt }]
            : []),
          ...(cashAmount > 0
            ? [{ accountId: await resolveAccountId(tx, ret.companyId, "CASH"), credit: cashAmount }]
            : []),
          ...(returnedCost > 0
            ? [
                { accountId: await resolveAccountId(tx, ret.companyId, "INVENTORY"), debit: returnedCost },
                { accountId: await resolveAccountId(tx, ret.companyId, "COGS"), credit: returnedCost },
              ]
            : []),
        ]
      : [
          { accountId: await resolveAccountId(tx, ret.companyId, "SUPPLIER_PAYABLE"), debit: ret.total },
          { accountId: await resolveAccountId(tx, ret.companyId, "INVENTORY"), credit: ret.total },
        ];
    await postJournalEntry(tx, {
      companyId: ret.companyId,
      date: new Date(),
      description: `${isSale ? "مرتجع مبيعات" : "مرتجع مشتريات"} ${ret.returnNumber ?? ret.id}`,
      referenceType: "RETURN",
      referenceId: ret.id,
      lines,
    });
  }
}

/** Undo all of the above when a simple return is rejected or deleted. */
export async function reverseSimpleReturnEffects(
  tx: PrismaTx,
  ret: SimpleReturnEffects,
  actorId: string,
): Promise<void> {
  // The return's ledger entry is reversed, never deleted. Deleting it erased
  // the credit note from the books as if it had never been posted; reversing it
  // with a written reason keeps the story and still nets every account to zero.
  await closeOutJournalEntries(tx as never, {
    referenceTypes: ["RETURN"],
    referenceId: ret.id,
    companyId: ret.companyId,
    reason: `عكس قيد ${ret.type === "SALE_RETURN" ? "مرتجع مبيعات" : "مرتجع مشتريات"} ${ret.returnNumber ?? ret.id} — إلغاء أو حذف المرتجع`,
    reversalReferenceType: "RETURN_REVERSAL",
  });

  if (!ret.warehouseId) return;
  const isSale = ret.type === "SALE_RETURN";
  const ref = `${SIMPLE_RETURN_REF_PREFIX}${ret.id}`;

  if (isSale) {
    const inv = await tx.warehouseInventory.findUnique({
      where: { warehouseId_productId: { warehouseId: ret.warehouseId, productId: ret.productId } },
    });
    if (!inv || inv.quantity < ret.quantity) throw new Error("INSUFFICIENT_STOCK");
    await tx.warehouseInventory.update({
      where: { warehouseId_productId: { warehouseId: ret.warehouseId, productId: ret.productId } },
      data: { quantity: inv.quantity - ret.quantity },
    });
  } else {
    await tx.warehouseInventory.upsert({
      where: { warehouseId_productId: { warehouseId: ret.warehouseId, productId: ret.productId } },
      update: { quantity: { increment: ret.quantity } },
      create: { warehouseId: ret.warehouseId, productId: ret.productId, quantity: ret.quantity },
    });
  }

  await tx.stockMovement.create({
    data: {
      warehouseId: ret.warehouseId,
      productId: ret.productId,
      quantity: ret.quantity,
      movementType: "ADJUSTMENT",
      referenceId: ret.id,
      notes: `إلغاء مرتجع — ${ref}`,
    },
  });

  const settlement = await tx.settlement.findUnique({
    where: { returnTransactionId: ret.id },
    select: { id: true, settlementNumber: true },
  });
  const legacySettlement = settlement ?? await tx.settlement.findUnique({
    where: { settlementNumber: ref },
    select: { id: true, settlementNumber: true },
  });
  let cashRefunded = 0;
  if (legacySettlement) {
    const treasuryTx = await tx.treasuryTransaction.findUnique({
      where: { settlementId: legacySettlement.id },
      select: { id: true, amount: true, isDeleted: true, reversedTransactionId: true },
    });
    if (treasuryTx && !treasuryTx.isDeleted && !treasuryTx.reversedTransactionId) {
      cashRefunded = Number(treasuryTx.amount ?? 0);
      await reverseTreasuryTransaction(
        tx,
        treasuryTx.id,
        actorId,
        `عكس رد مبلغ مرتجع ${ret.returnNumber || ref}`,
      );
    }
    await tx.supplierPayment.deleteMany({ where: { docNumber: legacySettlement.settlementNumber } });
    await tx.settlement.delete({ where: { id: legacySettlement.id } });
  }

  const cashToRestore = isSale ? cashRefunded : ret.total;
  if (cashToRestore > 0) {
    const cash = await tx.account.findFirst({
      where: { companyId: ret.companyId, code: "1001" },
      select: { id: true },
    });
    if (cash) {
      await tx.account.update({
        where: { id: cash.id },
        data: { balance: isSale ? { increment: cashToRestore } : { decrement: cashToRestore } },
      });
    }
  }

  const debtRestore = isSale ? Math.max(0, Number((ret.total - cashRefunded).toFixed(2))) : 0;
  if (isSale && ret.customerId && debtRestore > 0) {
    await tx.customerLedger.upsert({
      where: { customerId_companyId: { customerId: ret.customerId, companyId: ret.companyId } },
      update: { balance: { increment: debtRestore } },
      create: { customerId: ret.customerId, companyId: ret.companyId, balance: debtRestore },
    });
    const customer = await tx.customer.findUnique({
      where: { id: ret.customerId },
      select: { remainingDebt: true },
    });
    await tx.customer.update({
      where: { id: ret.customerId },
      data: { remainingDebt: (customer?.remainingDebt ?? 0) + debtRestore },
    });
  }
}
