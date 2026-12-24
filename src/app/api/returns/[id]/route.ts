import { withApiErrors } from "@/lib/api-errors";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { prisma } from "@/lib/prisma";
import { auditEntryDeletion, claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { recalculatePaymentStatus } from "@/lib/payment-status";
import { assertReturnWithinSold, purchaseReturnJournalSplit, resolvePurchaseReturnCost, resolveSalesReturnCost } from "@/lib/return-cost";
import {
  isSimpleReturn,
  postSimpleReturnEffects,
  reverseSimpleReturnEffects,
} from "@/lib/returns-simple";
import { returnSettlementSplit } from "@/lib/return-settlement";
import { TreasuryError, postTreasuryTransaction, requireCompanyTreasury, reverseTreasuryTransaction, validateTreasuryForCompany } from "@/lib/treasury";
import { nextDocumentNumber } from "@/lib/document-number";
import { displayOrderReference } from "@/lib/order-reference";
import type { ReturnStatus } from "@/generated/prisma/enums";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { NEGATIVE_STOCK_PREFIX, negativeStockErrorText, negativeStockMessage, isNegativeStockError } from "@/lib/negative-stock";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * The stock guard's refusal, with the numbers the accountant needs: which item,
 * how much this operation takes out of the warehouse, and what it really holds.
 * «الكمية المتاحة لا تكفي» alone left them hunting for the item and the
 * balance; the return number, the item and the shortage are all in the line now.
 */
async function negativeStockFailure(
  tx: Tx,
  existing: { id: string; productId: string; quantity: number; warehouseId: string | null; returnNumber?: string | null },
  action: string,
  available: number,
): Promise<Error> {
  const [product, warehouse] = await Promise.all([
    tx.product.findUnique({ where: { id: existing.productId }, select: { name: true } }),
    existing.warehouseId
      ? tx.warehouse.findUnique({ where: { id: existing.warehouseId }, select: { name: true } })
      : Promise.resolve(null),
  ]);
  return new Error(
    NEGATIVE_STOCK_PREFIX + negativeStockMessage({
      action,
      document: existing.returnNumber ?? existing.id,
      productName: product?.name ?? "صنف محذوف من السجل",
      quantity: existing.quantity,
      available,
      warehouseName: warehouse?.name ?? null,
    }),
  );
}

/**
 * Reversing an approved sale return takes the units back out of the store, and
 * they may already be sold. Refusing outright left a wrong return with no way
 * back — the accountant's mistake was permanent. The reversal asks once, with
 * the numbers, and goes through when the person says the balance may go
 * negative. Every other stock guard keeps refusing.
 */
class ReversalStockConfirmation extends Error {
  constructor(
    readonly text: string,
    readonly available: number,
    readonly quantity: number,
    readonly warehouseName: string | null,
    readonly productName: string | null,
  ) {
    super("NEGATIVE_STOCK_CONFIRM_REQUIRED");
    this.name = "ReversalStockConfirmation";
  }
}

async function reversalNeedsConfirmation(
  tx: Tx,
  existing: { id: string; productId: string; quantity: number; warehouseId: string | null; returnNumber?: string | null },
  available: number,
): Promise<ReversalStockConfirmation> {
  const [product, warehouse] = await Promise.all([
    tx.product.findUnique({ where: { id: existing.productId }, select: { name: true } }),
    existing.warehouseId
      ? tx.warehouse.findUnique({ where: { id: existing.warehouseId }, select: { name: true } })
      : Promise.resolve(null),
  ]);
  const productName = product?.name ?? null;
  const warehouseName = warehouse?.name ?? null;
  const resulting = Math.round((available - existing.quantity) * 100) / 100;
  const text =
    `إلغاء المرتجع ${existing.returnNumber ?? existing.id} محتاج يخرج ${existing.quantity} من ` +
    `${productName ? `«${productName}»` : "الصنف"}${warehouseName ? ` من مستودع «${warehouseName}»` : ""}، ` +
    `والمتاح دلوقتي ${available} — يعني الرصيد هيبقى ${resulting}. ` +
    `لو أكدت، الإلغاء هيتم والرصيد هينزل سالب لحد ما تتسجل حركة دخول.`;
  return new ReversalStockConfirmation(text, available, existing.quantity, warehouseName, productName);
}

async function claimStatusTransition(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  id: string,
  from: ReturnStatus,
  to: ReturnStatus,
) {
  const claimed = await tx.returnTransaction.updateMany({
    where: { id, status: from },
    data: { status: to },
  });
  if (claimed.count !== 1) throw new Error("RETURN_ALREADY_PROCESSED");
}

async function claimPendingApproval(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  id: string,
) {
  await claimStatusTransition(tx, id, "PENDING", "APPROVED");
}

function matchesReturnNumber(description: string, label: string): boolean {
  // Whole-token match so RET-2026-000004 never matches RET-2026-0000041.
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9-])${escaped}([^A-Za-z0-9-]|$)`).test(description);
}

type ReturnTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Reverse every live voucher of a legacy (invoice-linked) return and report
 * how much cash had gone back to the customer. Reversing a customer PAYMENT
 * voucher also pushes the customer balance down by the same amount, so that
 * side effect is cancelled here: the caller restores only the debt part.
 */
async function reverseLegacyReturnTreasury(
  tx: ReturnTx,
  ret: { id: string; companyId: string; returnNumber?: string | null; customerId?: string | null },
  actorId: string,
): Promise<{ cashRefunded: number }> {
  const label = ret.returnNumber || ret.id;
  const reason = `عكس مرتجع ${label}`;
  let cashRefunded = 0;
  const linkedSettlement = await tx.settlement.findUnique({
    where: { returnTransactionId: ret.id },
    select: { treasuryTransaction: { select: { id: true, status: true, isDeleted: true, reversedTransactionId: true } } },
  });
  const linkedTx = linkedSettlement?.treasuryTransaction;
  if (linkedTx?.status === "POSTED" && !linkedTx.isDeleted && !linkedTx.reversedTransactionId) {
    await reverseTreasuryTransaction(tx, linkedTx.id, actorId, reason);
  }
  const transactions = await tx.treasuryTransaction.findMany({
    where: {
      companyId: ret.companyId,
      OR: [
        // New vouchers carry the return id explicitly; this is the real link.
        { returnTransactionId: ret.id },
        // Legacy vouchers have no link, so fall back to the description once and
        // verify the number as a whole token below (002 is not 0021).
        {
          returnTransactionId: null,
          OR: [
            { description: { contains: ret.id } },
            ...(ret.returnNumber ? [{ description: { contains: ret.returnNumber } }] : []),
          ],
        },
      ],
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      ...(linkedTx ? { id: { not: linkedTx.id } } : {}),
    },
    select: {
      id: true,
      voucherType: true,
      partyType: true,
      customerId: true,
      amount: true,
      description: true,
      returnTransactionId: true,
    },
  });
  const tokens = transactions.filter(
    (transaction) =>
      transaction.returnTransactionId === ret.id ||
      typeof transaction.description !== "string" ||
      matchesReturnNumber(transaction.description, label),
  );
  for (const transaction of tokens) {
    await reverseTreasuryTransaction(tx, transaction.id, actorId, reason);
    if (transaction.voucherType === "PAYMENT" && transaction.partyType === "CUSTOMER" && transaction.customerId) {
      cashRefunded += transaction.amount;
      // cancel the balance change made by reversing the refund voucher
      await tx.customer.update({
        where: { id: transaction.customerId },
        data: { remainingDebt: { increment: transaction.amount } },
      });
      await tx.customerLedger.upsert({
        where: { customerId_companyId: { customerId: transaction.customerId, companyId: ret.companyId } },
        update: { balance: { increment: transaction.amount } },
        create: { customerId: transaction.customerId, companyId: ret.companyId, balance: transaction.amount },
      });
    }
  }
  return { cashRefunded };
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth();
    if (!user) {
      return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    }

    const actor = await requirePageAccess("returns");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    const ret = await prisma.returnTransaction.findUnique({
      where: { id },
      include: {
        company: true,
        customer: true,
        supplier: true,
        product: true,
        warehouse: true,
        // The invoice numbers travel with the record: the approval dialog needs
        // them to say what the return is worth before anything is confirmed.
        salesOrder: { select: { id: true, invoiceNumber: true, total: true, paidAmount: true, creditUsed: true } },
        salesOrderItem: { select: { id: true, unitPrice: true, quantity: true, discount: true } },
        purchaseOrder: { select: { id: true, orderNumber: true, total: true, paidAmount: true } },
        purchaseOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
      },
    });

    if (!ret) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, ret.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    return NextResponse.json(ret);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("returns", "edit");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json();
    const { status, reason } = body;
    // The reversal may drive the balance below zero, but only after the person
    // has seen the number and said yes.
    const allowNegativeStock = body.allowNegativeStock === true;
    // How the customer gets his money back when a return is approved: as a
    // credit on his account (the default — nothing leaves the treasury) or as
    // cash out of the treasury with a payment voucher.
    const settlement: "credit" | "cash" = body.settlement === "cash" ? "cash" : "credit";

    const existing = await prisma.returnTransaction.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    let approvedWarehouseId: string | null = null;

    if (status && status !== existing.status) {
      if (!["PENDING", "APPROVED", "REJECTED", "COMPLETED"].includes(status)) {
        return NextResponse.json({ error: "حالة غير صالحة" }, { status: 400 });
      }
      const allowed =
        status === existing.status ||
        (existing.status === "PENDING" && ["APPROVED", "REJECTED"].includes(status)) ||
        (existing.status === "APPROVED" && ["COMPLETED", "REJECTED"].includes(status));
      if (!allowed) {
        return NextResponse.json(
          { error: "انتقال حالة المرتجع غير مسموح", code: "INVALID_STATUS_TRANSITION" },
          { status: 400 }
        );
      }
      // A refund voucher is matched by its return number; without one a legacy
      // reversal has to search free text, which is exactly how money was missed.
      if (status === "APPROVED" && existing.status === "PENDING" && !existing.returnNumber) {
        return NextResponse.json(
          { error: "لا يمكن اعتماد مرتجع بدون رقم مرتجع", code: "RETURN_NUMBER_REQUIRED" },
          { status: 400 }
        );
      }

      if (status === "REJECTED" && existing.status === "APPROVED") {
        claimAudit("ReturnTransaction");
        await auditTransaction(async (tx) => {
          await recordAudit(tx, {
            entity: "ReturnTransaction",
            entityId: id,
            action: "UPDATE",
            before: existing,
            after: { status: "REVERSED", note: "إلغاء مرتجع معتمد" },
          });
          // Claim the transition inside the same transaction as the effects:
          // if anything below fails nothing is applied, and a second click sees
          // REVERSED already and cannot apply the stock/balance effects twice.
          await claimStatusTransition(tx, id, "APPROVED", "REVERSED");
          if (isSimpleReturn(existing)) {
            await reverseSimpleReturnEffects(tx, existing, actor.id);
            return;
          }
          const { cashRefunded } = await reverseLegacyReturnTreasury(tx, existing, actor.id);
          // The credit note's ledger entry goes with it: an undone return used
          // to leave its entry posted after the goods and the cash came back.
          await auditEntryDeletion(tx, { referenceType: "RETURN", referenceId: id }, "عكس قيد مرتجع");
          await closeOutJournalEntries(tx, {
            referenceTypes: ["RETURN", "RETURN_REVERSAL"],
            referenceId: id,
            companyId: existing.companyId ?? "",
            reason: `إلغاء المرتجع ${existing.returnNumber ?? id}`,
            reversalReferenceType: "RETURN_REVERSAL",
          });
          const debtRestore = existing.type === "SALE_RETURN" ? Math.max(0, existing.total - cashRefunded) : existing.total;

          if (existing.warehouseId) {
            // Sale returns added stock on approval -> removing them takes it back out.
            // Purchase returns removed stock on approval -> rejecting restores it.
            const delta = existing.type === "PURCHASE_RETURN" ? existing.quantity : -existing.quantity;
            if (delta < 0) {
              const inv = await tx.warehouseInventory.findUnique({
                where: { warehouseId_productId: { warehouseId: existing.warehouseId, productId: existing.productId } },
              });
              const available = inv?.quantity ?? 0;
              if (!inv || available < existing.quantity) {
                // Not confirmed yet: ask, with the numbers. Confirmed: the
                // reversal goes through and the balance lands negative, which
                // the next receipt clears.
                if (!allowNegativeStock) {
                  throw await reversalNeedsConfirmation(tx, existing, available);
                }
              }
              await tx.warehouseInventory.upsert({
                where: { warehouseId_productId: { warehouseId: existing.warehouseId, productId: existing.productId } },
                update: { quantity: available - existing.quantity },
                create: { warehouseId: existing.warehouseId, productId: existing.productId, quantity: -existing.quantity },
              });
            } else {
              await tx.warehouseInventory.upsert({
                where: { warehouseId_productId: { warehouseId: existing.warehouseId, productId: existing.productId } },
                update: { quantity: { increment: delta } },
                create: { warehouseId: existing.warehouseId, productId: existing.productId, quantity: delta },
              });
            }

            await tx.stockMovement.create({
              data: {
                warehouseId: existing.warehouseId,
                productId: existing.productId,
                quantity: Math.abs(delta),
                movementType: "ADJUSTMENT",
                referenceId: id,
                notes: `إلغاء مرتجع — ${id}`,
              },
            });
          }

          if (existing.customerId && existing.companyId) {
            await tx.customerLedger.upsert({
              where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
              update: { balance: { increment: debtRestore } },
              create: { customerId: existing.customerId, companyId: existing.companyId, balance: debtRestore },
            });
            if (existing.type === "SALE_RETURN") {
              const debtBefore = await tx.customer.findUnique({
                where: { id: existing.customerId },
                select: { remainingDebt: true },
              });
              await tx.customer.update({
                where: { id: existing.customerId },
                data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) + debtRestore },
              });
            }
          }

          // Reverse the auto ADDITION settlement created for a purchase return and
          // restore the purchase order total.
          if (existing.type === "PURCHASE_RETURN" && existing.purchaseOrderId && existing.companyId) {
            await tx.settlement.deleteMany({
              where: {
                returnTransactionId: existing.id,
              },
            });
            const po = await tx.purchaseOrder.findUnique({
              where: { id: existing.purchaseOrderId },
              select: { total: true },
            });
            const restored = Number(((po?.total || 0) + existing.total).toFixed(2));
            await tx.purchaseOrder.update({
              where: { id: existing.purchaseOrderId },
              data: { total: restored },
            });
          }
        }, { timeout: 30_000, maxWait: 10_000 });
      }

      if (status === "APPROVED" && existing.status === "PENDING") {
        const warehouse = existing.warehouseId
          ? { id: existing.warehouseId }
          : await prisma.warehouse.findFirst({ where: { companyId: existing.companyId, isMain: true }, select: { id: true } });
        if (!warehouse) throw new Error("NO_WAREHOUSE");

        if (isSimpleReturn(existing)) {
          if (!warehouse) throw new Error("NO_WAREHOUSE");
          approvedWarehouseId = warehouse.id;
          claimAudit("ReturnTransaction");
          await auditTransaction(async (tx) => {
            await recordAudit(tx, {
              entity: "ReturnTransaction",
              entityId: id,
              action: "UPDATE",
              before: existing,
              after: { status: "APPROVED", note: "اعتماد مرتجع بسيط" },
            });
            await claimPendingApproval(tx, id);
            await postSimpleReturnEffects(
              tx,
              { ...existing, warehouseId: warehouse.id },
              actor.id,
              readOverdraftConfirmation(body)
            );
          }, { timeout: 30_000, maxWait: 10_000 });
        } else if (warehouse && existing.type === "SALE_RETURN") {
          claimAudit("ReturnTransaction");
          await auditTransaction(async (tx) => {
            await recordAudit(tx, {
              entity: "ReturnTransaction",
              entityId: id,
              action: "UPDATE",
              before: existing,
              after: { status: "APPROVED", note: "اعتماد مرتجع" },
            });
            await claimPendingApproval(tx, id);
            await tx.warehouseInventory.upsert({
              where: { warehouseId_productId: { warehouseId: warehouse.id, productId: existing.productId } },
              update: { quantity: { increment: existing.quantity } },
              create: { warehouseId: warehouse.id, productId: existing.productId, quantity: existing.quantity },
            });

            await tx.stockMovement.create({
              data: {
                warehouseId: warehouse.id,
                productId: existing.productId,
                quantity: existing.quantity,
                movementType: "SALE_RETURN_IN",
                referenceId: id,
                notes: `مرتجع مبيعات — ${id}`,
              },
            });

            const order = existing.salesOrderId
              ? await tx.salesOrder.findUnique({
                  where: { id: existing.salesOrderId },
                  select: { id: true, total: true, paidAmount: true, creditUsed: true, invoiceNumber: true },
                })
              : null;
            // Split the return: the unpaid part of the invoice reduces the customer's
            // debt, only the rest was really paid and goes back as cash. A paid cash
            // invoice never touches the customer balance.
            const previous = order
              ? await tx.returnTransaction.aggregate({
                  where: { salesOrderId: order.id, id: { not: id }, status: { in: ["APPROVED", "COMPLETED"] } },
                  _sum: { total: true },
                })
              : null;
            // Earlier approved returns already took part of the paid money back,
            // so the pool they leave behind is what this one can split.
            const split = returnSettlementSplit({
              returnTotal: existing.total,
              invoiceTotal: order?.total ?? 0,
              paidAmount: order?.paidAmount ?? 0,
              creditUsed: order?.creditUsed ?? 0,
              earlierReturnsTotal: previous?._sum.total ?? 0,
              settlement,
            });
            const refundCash = split.cash;
            const refundToDebt = split.toDebt;
            // The part that was really paid is cash only when the person chose
            // cash. On credit it stays with the customer as money under his
            // account, which the next invoice spends before any cash moves.
            const balanceCredit = split.toBalance;
            if (settlement === "cash" && refundCash > 0) {
              const treasury = await requireCompanyTreasury(tx, existing.companyId);
              const orderRef = order ? ` — فاتورة ${order.invoiceNumber || displayOrderReference(order.id, "SO")}` : "";
              await postTreasuryTransaction(tx, {
                accounting: "skip",
                companyId: existing.companyId,
                treasuryId: treasury.id,
                direction: "OUT",
                voucherType: "PAYMENT",
                amount: refundCash,
                description: `رد مبلغ مرتجع مبيعات ${existing.returnNumber ?? ""}${orderRef}`.replace(/\s+/g, " ").trim(),
                partyType: existing.customerId ? "CUSTOMER" : "OTHER",
                customerId: existing.customerId ?? undefined,
                returnTransactionId: existing.id,
                createdBy: actor.id,
                skipSideEffects: true,
                ...readOverdraftConfirmation(body),
              });
            }

            if (existing.customerId && balanceCredit > 0) {
              await tx.customerLedger.upsert({
                where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
                update: { balance: { decrement: balanceCredit } },
                create: { customerId: existing.customerId, companyId: existing.companyId, balance: -balanceCredit },
              });
              const debtBefore = await tx.customer.findUnique({
                where: { id: existing.customerId },
                select: { remainingDebt: true },
              });
              await tx.customer.update({
                where: { id: existing.customerId },
                data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) - balanceCredit },
              });
            }

            // The return and its entry land together, in the sale's own split.
            {
              const tax = Number(existing.taxAmount ?? 0);
              const net = Number((existing.total - tax).toFixed(2));
              // The goods came back to the warehouse, so their cost comes back
              // to the inventory account and out of cost of goods sold. Without
              // this the return credited the customer and left the cost of the
              // returned units sitting in the profit and loss.
              // The returned units come back at the cost this invoice posted,
              // never at today's purchase price: a sale that took 150 out of
              // inventory must put 150 back. When the invoice cannot say what
              // that cost was, the approval stops instead of guessing.
              let returnedCost = 0;
              if (existing.productId) {
                const basis = await resolveSalesReturnCost(tx as never, {
                  companyId: existing.companyId,
                  salesOrderId: existing.salesOrderId,
                  productId: existing.productId,
                  quantity: Number(existing.quantity ?? 0),
                  excludeReturnId: existing.id,
                });
                if (existing.salesOrderId) {
                  await assertReturnWithinSold(tx as never, {
                    salesOrderId: existing.salesOrderId,
                    productId: existing.productId,
                    quantity: Number(existing.quantity ?? 0),
                    unitCost: basis.unitCost,
                    excludeReturnId: existing.id,
                  });
                }
                returnedCost = Math.round(basis.unitCost * Number(existing.quantity ?? 0) * 100) / 100;
              }
              await postJournalEntry(tx, {
                companyId: existing.companyId,
                date: new Date(),
                description: `مرتجع مبيعات ${existing.returnNumber ?? displayOrderReference(existing.id, "SO")}`,
                referenceType: "RETURN",
                referenceId: existing.id,
                lines: [
                  { accountId: await resolveAccountId(tx, existing.companyId, "SALES_REVENUE"), debit: net },
                  ...(tax > 0
                    ? [{ accountId: await resolveAccountId(tx, existing.companyId, "VAT_OUTPUT"), debit: tax }]
                    : []),
                  // The whole credit note comes off the customer's account, and
                  // only the cash part goes to the box. On «رصيد دائن» the entry
                  // credits the receivable for the full value — the customer now
                  // carries that money, not the treasury.
                  ...(balanceCredit > 0
                    ? [{ accountId: await resolveAccountId(tx, existing.companyId, "CUSTOMER_RECEIVABLE"), credit: balanceCredit }]
                    : []),
                  ...(settlement === "cash" && refundCash > 0
                    ? [{ accountId: await resolveAccountId(tx, existing.companyId, "CASH"), credit: refundCash }]
                    : []),
                  ...(returnedCost > 0
                    ? [
                        { accountId: await resolveAccountId(tx, existing.companyId, "INVENTORY"), debit: returnedCost },
                        { accountId: await resolveAccountId(tx, existing.companyId, "COGS"), credit: returnedCost },
                      ]
                    : []),
                ],
              });
            }
          }, { timeout: 30_000, maxWait: 10_000 });
        }

        if (warehouse && existing.type === "PURCHASE_RETURN") {
          claimAudit("ReturnTransaction");
          await auditTransaction(async (tx) => {
            await recordAudit(tx, {
              entity: "ReturnTransaction",
              entityId: id,
              action: "UPDATE",
              before: existing,
              after: { status: "APPROVED", note: "اعتماد مرتجع" },
            });
            await claimPendingApproval(tx, id);
            const inv = await tx.warehouseInventory.findUnique({
              where: { warehouseId_productId: { warehouseId: warehouse.id, productId: existing.productId } },
            });
            const available = inv?.quantity ?? 0;
            if (!inv || available < existing.quantity) {
              throw await negativeStockFailure(tx, existing, "اعتماد مرتجع المشتريات", available);
            }
            await tx.warehouseInventory.update({
              where: { warehouseId_productId: { warehouseId: warehouse.id, productId: existing.productId } },
              data: { quantity: available - existing.quantity },
            });

            await tx.stockMovement.create({
              data: {
                warehouseId: warehouse.id,
                productId: existing.productId,
                quantity: existing.quantity,
                movementType: "PURCHASE_RETURN_OUT",
                referenceId: id,
                notes: `مرتجع مشتريات — ${id}`,
              },
            });

            // A purchase return only brings cash back for the part of the order
            // the company actually paid. Returning goods on a credit invoice
            // clears the payable; paying cash as well handed the company the
            // money twice (payable down and cash in) with no entry behind it.
            // The refund follows the same split the sales return already uses.
            const purchaseOrder = existing.purchaseOrderId
              ? await tx.purchaseOrder.findUnique({
                  where: { id: existing.purchaseOrderId },
                  select: { id: true, total: true, paidAmount: true, orderNumber: true },
                })
              : null;
            const earlierReturns = purchaseOrder
              ? await tx.returnTransaction.aggregate({
                  where: {
                    purchaseOrderId: purchaseOrder.id,
                    id: { not: id },
                    status: { in: ["APPROVED", "COMPLETED"] },
                  },
                  _sum: { total: true },
                })
              : null;
            // The same choice the customer side has, in the supplier's words:
            // «رصيد دائن للمورد» (the default — nothing comes into the treasury,
            // the value comes off what we owe him and the excess stays as credit
            // we spend on a later invoice) or «استرداد نقدي من الخزينة».
            const purchaseSplit = returnSettlementSplit({
              returnTotal: existing.total,
              invoiceTotal: Number(purchaseOrder?.total ?? 0),
              paidAmount: Number(purchaseOrder?.paidAmount ?? 0),
              creditUsed: 0,
              earlierReturnsTotal: Number(earlierReturns?._sum.total ?? 0),
              settlement,
            });
            const refundCash = purchaseSplit.cash;
            // The payable is relieved by the whole value on credit, and by the
            // unpaid part only when the cash comes back.
            const refundToDebt = purchaseSplit.toBalance;

            if (settlement === "cash" && refundCash > 0) {
              // The cash can come back into any of the company's boxes; the
              // default is only the fallback when the screen did not say.
              const requestedTreasuryId =
                typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null;
              const validatedTreasuryId = requestedTreasuryId
                ? await validateTreasuryForCompany(tx, requestedTreasuryId, existing.companyId)
                : null;
              const treasury = validatedTreasuryId
                ? { id: validatedTreasuryId }
                : await requireCompanyTreasury(tx, existing.companyId);
              const settlementNumber = await nextDocumentNumber(tx, "SETTLEMENT");
              const settlement = await tx.settlement.create({
                data: {
                  companyId: existing.companyId,
                  treasuryId: treasury.id,
                  amount: refundCash,
                  paymentMethod: "CASH",
                  reason: `مرتجع مشتريات ${existing.returnNumber ?? id}`,
                  direction: "ADDITION",
                  status: "VERIFIED",
                  collectedBy: actor.id,
                  settlementNumber,
                  returnTransactionId: id,
                },
              });
              await postTreasuryTransaction(tx, {
                accounting: "skip",
                companyId: existing.companyId,
                treasuryId: treasury.id,
                direction: "IN",
                voucherType: "RECEIPT",
                amount: refundCash,
                description: `رد مبلغ مرتجع مشتريات ${existing.returnNumber ?? id}${
                  purchaseOrder?.orderNumber ? ` — ${purchaseOrder.orderNumber}` : ""
                }`,
                // The money came from the supplier, so the receipt has to land on
                // their account; otherwise the refund never nets against the
                // payable it was meant to settle.
                partyType: "SUPPLIER",
                supplierId: existing.supplierId ?? undefined,
                settlementId: settlement.id,
                returnTransactionId: existing.id,
                createdBy: actor.id,
                skipSideEffects: true,
              });
            }

            // The goods left the warehouse and the supplier owes the money
            // back, so the return has to move the books too: the inventory
            // comes down and the payable with it. Approved purchase returns
            // used to move stock and cash and post nothing.
            await postJournalEntry(tx, {
              companyId: existing.companyId,
              date: new Date(),
              description: `مرتجع مشتريات ${existing.returnNumber ?? existing.id}`,
              referenceType: "RETURN",
              referenceId: existing.id,
              // Inventory comes down at the cost the receipt actually posted, the
              // supplier is relieved by the return's own value, and any gap
              // between the two is a purchase price difference on its own
              // account — never a silent change to inventory or to profit.
              lines: await (async () => {
                const basis = await resolvePurchaseReturnCost(tx as never, {
                  purchaseOrderId: existing.purchaseOrderId,
                  productId: existing.productId,
                  quantity: Number(existing.quantity ?? 0),
                });
                const inventoryCost = Math.round(
                  basis.unitCost * Number(existing.quantity ?? 0) * 100,
                ) / 100;
                const split = purchaseReturnJournalSplit({
                  total: Number(existing.total ?? 0),
                  refundToDebt,
                  refundCash,
                  inventoryCost,
                });
                return Promise.all(
                  split.map(async (line) => ({
                    accountId: await resolveAccountId(tx, existing.companyId, line.role),
                    ...(line.debit !== undefined ? { debit: line.debit } : {}),
                    ...(line.credit !== undefined ? { credit: line.credit } : {}),
                  })),
                );
              })(),
            });

            if (existing.purchaseOrderId) {
              const po = await tx.purchaseOrder.findUnique({
                where: { id: existing.purchaseOrderId },
                select: { total: true },
              });
              const reduced = Math.max(0, Number(((po?.total || 0) - existing.total).toFixed(2)));
              await tx.purchaseOrder.update({
                where: { id: existing.purchaseOrderId },
                data: { total: reduced },
              });
            }
          }, { timeout: 30_000, maxWait: 10_000 });
        }
      }
    }

    const updated = await prisma.returnTransaction.update({
      where: { id },
      data: {
        // An approved return that is undone is REVERSED, not REJECTED (never approved).
        ...(status && { status: status === "REJECTED" && existing.status === "APPROVED" ? "REVERSED" : status }),
        ...(reason !== undefined && { reason }),
        ...(approvedWarehouseId && { warehouseId: approvedWarehouseId }),
        // How the money came back, so the return's own details say it and a
        // reversal knows what it is undoing.
        ...(status === "APPROVED" ? { settlementMode: settlement.toUpperCase() } : {}),
      },
      include: {
        company: true,
        customer: true,
        product: true,
        warehouse: true,
        salesOrder: { select: { id: true } },
        salesOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
      },
    });

    // Recalculate payment status for the parent order if status changed
    if (status && existing.salesOrderId) {
      await recalculatePaymentStatus(prisma, existing.salesOrderId);
    }

    return NextResponse.json(updated);
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "RETURN_ALREADY_PROCESSED") {
      return NextResponse.json({ error: "تمت معالجة المرتجع بالفعل", code: "RETURN_ALREADY_PROCESSED" }, { status: 409 });
    }
    if (error instanceof ReversalStockConfirmation) {
      return NextResponse.json(
        {
          error: error.text,
          code: "NEGATIVE_STOCK_CONFIRM_REQUIRED",
          needsConfirmation: true,
          available: error.available,
          quantity: error.quantity,
          resultingBalance: Math.round((error.available - error.quantity) * 100) / 100,
          productName: error.productName,
          warehouseName: error.warehouseName,
        },
        { status: 409 },
      );
    }
    if (isNegativeStockError(error)) {
      return NextResponse.json({ error: negativeStockErrorText(error), code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error instanceof Error && error.message === "INSUFFICIENT_STOCK") {
      return NextResponse.json({ error: "الكمية المتاحة لا تكفي لهذه العملية — لا يُسمح برصيد سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error instanceof Error && error.message === "NO_WAREHOUSE") {
      return NextResponse.json({ error: "لا يوجد مستودع رئيسي للشركة", code: "NO_WAREHOUSE" }, { status: 400 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error instanceof Error && error.message === "ACCOUNT_CHART_MISSING") {
      return NextResponse.json({ error: "حساب الصندوق (1001) غير موجود لهذه الشركة", code: "ACCOUNT_CHART_MISSING" }, { status: 400 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    console.error("Failed to update return:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("returns", "delete");
    if (!actor) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const { id } = await params;
    // The dialog asks why; the reason belongs in the record of the deletion.
    const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
    const deleteReason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const existing = await prisma.returnTransaction.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    if (existing.status === "APPROVED" || existing.status === "COMPLETED") {
      claimAudit("ReturnTransaction");
      await auditTransaction(async (tx) => {
        // Logged first, inside the transaction: the row carries the whole return
        // as it was, and a rollback takes the row with it.
        await recordAudit(tx, {
          entity: "ReturnTransaction",
          entityId: id,
          action: "DELETE",
          before: { ...existing, deleteReason: deleteReason || null },
        });
        await claimStatusTransition(tx, id, existing.status, "REJECTED");
        if (isSimpleReturn(existing)) {
          await reverseSimpleReturnEffects(tx, existing, actor.id);
          await tx.returnTransaction.delete({ where: { id } });
          return;
        }
        const { cashRefunded } = await reverseLegacyReturnTreasury(tx, existing, actor.id);
          // The credit note's ledger entry goes with it: an undone return used
          // to leave its entry posted after the goods and the cash came back.
          await auditEntryDeletion(tx, { referenceType: "RETURN", referenceId: id }, "عكس قيد مرتجع");
          await closeOutJournalEntries(tx, {
            referenceTypes: ["RETURN", "RETURN_REVERSAL"],
            referenceId: id,
            companyId: existing.companyId ?? "",
            reason: `إلغاء المرتجع ${existing.returnNumber ?? id}`,
            reversalReferenceType: "RETURN_REVERSAL",
          });
        const debtRestore = existing.type === "SALE_RETURN" ? Math.max(0, existing.total - cashRefunded) : existing.total;

        if (existing.warehouseId) {
          // Sale returns added stock -> removing takes it out; purchase returns removed
          // stock -> deleting restores it.
          const delta = existing.type === "PURCHASE_RETURN" ? existing.quantity : -existing.quantity;
          if (delta < 0) {
            const inv = await tx.warehouseInventory.findUnique({
              where: { warehouseId_productId: { warehouseId: existing.warehouseId, productId: existing.productId } },
            });
            const available = inv?.quantity ?? 0;
            if (!inv || available < existing.quantity) {
              throw await negativeStockFailure(tx, existing, "حذف المرتجع", available);
            }
            await tx.warehouseInventory.update({
              where: { warehouseId_productId: { warehouseId: existing.warehouseId, productId: existing.productId } },
              data: { quantity: available - existing.quantity },
            });
          } else {
            await tx.warehouseInventory.upsert({
              where: { warehouseId_productId: { warehouseId: existing.warehouseId, productId: existing.productId } },
              update: { quantity: { increment: delta } },
              create: { warehouseId: existing.warehouseId, productId: existing.productId, quantity: delta },
            });
          }

          await tx.stockMovement.create({
            data: {
              warehouseId: existing.warehouseId,
              productId: existing.productId,
              quantity: Math.abs(delta),
              movementType: "ADJUSTMENT",
              referenceId: id,
              notes: `حذف مرتجع — ${id}`,
            },
          });
        }

        if (existing.customerId && existing.companyId) {
          await tx.customerLedger.upsert({
            where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
            update: { balance: { increment: debtRestore } },
            create: { customerId: existing.customerId, companyId: existing.companyId, balance: debtRestore },
          });
          if (existing.type === "SALE_RETURN") {
            const debtBefore = await tx.customer.findUnique({
              where: { id: existing.customerId },
              select: { remainingDebt: true },
            });
            await tx.customer.update({
              where: { id: existing.customerId },
              data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) + debtRestore },
            });
          }
        }

        if (existing.type === "PURCHASE_RETURN" && existing.purchaseOrderId && existing.companyId) {
          await tx.settlement.deleteMany({
            where: {
              returnTransactionId: existing.id,
            },
          });
          const po = await tx.purchaseOrder.findUnique({
            where: { id: existing.purchaseOrderId },
            select: { total: true },
          });
          const restored = Number(((po?.total || 0) + existing.total).toFixed(2));
          await tx.purchaseOrder.update({
            where: { id: existing.purchaseOrderId },
            data: { total: restored },
          });
        }
        await tx.returnTransaction.delete({ where: { id } });
      }, { timeout: 30_000, maxWait: 10_000 });
    } else {
      await prisma.returnTransaction.delete({ where: { id } });
    }

    // Recalculate payment status for the parent order
    if (existing.salesOrderId) {
      await recalculatePaymentStatus(prisma, existing.salesOrderId);
    }

    return NextResponse.json({ message: "تم حذف المرتجع" });
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "RETURN_ALREADY_PROCESSED") {
      return NextResponse.json({ error: "تمت معالجة المرتجع بالفعل", code: "RETURN_ALREADY_PROCESSED" }, { status: 409 });
    }
    if (isNegativeStockError(error)) {
      return NextResponse.json({ error: negativeStockErrorText(error), code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error instanceof Error && error.message === "INSUFFICIENT_STOCK") {
      return NextResponse.json({ error: "الكمية المتاحة لا تكفي لهذه العملية — لا يُسمح برصيد سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    console.error("Failed to delete return:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
