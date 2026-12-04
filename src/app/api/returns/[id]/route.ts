import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { recalculatePaymentStatus } from "@/lib/payment-status";
import {
  isSimpleReturn,
  postSimpleReturnEffects,
  reverseSimpleReturnEffects,
} from "@/lib/returns-simple";
import { ensureDefaultTreasury, postTreasuryTransaction, reverseTreasuryTransaction } from "@/lib/treasury";
import { nextDocumentNumber } from "@/lib/document-number";

async function claimPendingApproval(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  id: string,
) {
  const claimed = await tx.returnTransaction.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "APPROVED" },
  });
  if (claimed.count !== 1) throw new Error("RETURN_ALREADY_PROCESSED");
}

async function reverseLegacyReturnTreasury(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  ret: { id: string; companyId: string },
  actorId: string,
) {
  const linkedSettlement = await tx.settlement.findUnique({
    where: { returnTransactionId: ret.id },
    select: { treasuryTransaction: { select: { id: true, status: true, isDeleted: true, reversedTransactionId: true } } },
  });
  const linkedTx = linkedSettlement?.treasuryTransaction;
  if (linkedTx?.status === "POSTED" && !linkedTx.isDeleted && !linkedTx.reversedTransactionId) {
    await reverseTreasuryTransaction(tx, linkedTx.id, actorId, `Reverse return ${ret.id}`);
  }
  const transactions = await tx.treasuryTransaction.findMany({
    where: {
      companyId: ret.companyId,
      description: { contains: ret.id },
      status: "POSTED",
      isDeleted: false,
      reversedTransactionId: null,
      ...(linkedTx ? { id: { not: linkedTx.id } } : {}),
    },
    select: { id: true },
  });
  for (const transaction of transactions) {
    await reverseTreasuryTransaction(tx, transaction.id, actorId, `Reverse return ${ret.id}`);
  }
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const actor = await requirePageAccess("returns");
    if (!actor) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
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
        salesOrder: { select: { id: true } },
        salesOrderItem: { select: { id: true, unitPrice: true, quantity: true, discount: true } },
        purchaseOrder: { select: { id: true } },
        purchaseOrderItem: { select: { id: true, unitPrice: true, quantity: true } },
      },
    });

    if (!ret) {
      return NextResponse.json({ error: "Return not found" }, { status: 404 });
    }

    return NextResponse.json(ret);
  } catch {
    return NextResponse.json({ error: "Failed to fetch return" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("returns", "edit");
    if (!actor) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const body = await request.json();
    const { status, reason } = body;

    const existing = await prisma.returnTransaction.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Return not found" }, { status: 404 });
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

      if (status === "REJECTED" && existing.status === "APPROVED") {
        await prisma.$transaction(async (tx) => {
          if (isSimpleReturn(existing)) {
            await reverseSimpleReturnEffects(tx, existing, actor.id);
            return;
          }
          await reverseLegacyReturnTreasury(tx, existing, actor.id);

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
                throw new Error("INSUFFICIENT_STOCK");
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
                notes: `إلغاء مرتجع — ${id}`,
              },
            });
          }

          if (existing.customerId && existing.companyId) {
            await tx.customerLedger.upsert({
              where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
              update: { balance: { increment: existing.total } },
              create: { customerId: existing.customerId, companyId: existing.companyId, balance: existing.total },
            });
            if (existing.type === "SALE_RETURN") {
              const debtBefore = await tx.customer.findUnique({
                where: { id: existing.customerId },
                select: { remainingDebt: true },
              });
              await tx.customer.update({
                where: { id: existing.customerId },
                data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) + existing.total },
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
        });
      }

      if (status === "APPROVED" && existing.status === "PENDING") {
        const warehouse = existing.warehouseId
          ? { id: existing.warehouseId }
          : await prisma.warehouse.findFirst({ where: { companyId: existing.companyId, isMain: true }, select: { id: true } });
        if (!warehouse) throw new Error("NO_WAREHOUSE");

        if (isSimpleReturn(existing)) {
          if (!warehouse) throw new Error("NO_WAREHOUSE");
          approvedWarehouseId = warehouse.id;
          await prisma.$transaction(async (tx) => {
            await claimPendingApproval(tx, id);
            await postSimpleReturnEffects(
              tx,
              { ...existing, warehouseId: warehouse.id },
              actor.id
            );
          });
        } else if (warehouse && existing.type === "SALE_RETURN") {
          await prisma.$transaction(async (tx) => {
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
              ? await tx.salesOrder.findUnique({ where: { id: existing.salesOrderId }, select: { paymentMethod: true } })
              : null;
            if (order?.paymentMethod === "CASH" && existing.customerId) {
              const treasury = await ensureDefaultTreasury(tx, existing.companyId);
              await postTreasuryTransaction(tx, {
                companyId: existing.companyId,
                treasuryId: treasury.id,
                direction: "OUT",
                voucherType: "PAYMENT",
                amount: existing.total,
                description: `رد مبلغ مرتجع مبيعات (${existing.returnNumber ?? id}) [${id}]`,
                partyType: "CUSTOMER",
                customerId: existing.customerId,
                createdBy: actor.id,
                skipSideEffects: true,
                allowNegativeOverride: true,
              });
            }

            if (existing.customerId) {
              await tx.customerLedger.upsert({
                where: { customerId_companyId: { customerId: existing.customerId, companyId: existing.companyId } },
                update: { balance: { decrement: existing.total } },
                create: { customerId: existing.customerId, companyId: existing.companyId, balance: -existing.total },
              });
              const debtBefore = await tx.customer.findUnique({
                where: { id: existing.customerId },
                select: { remainingDebt: true },
              });
              await tx.customer.update({
                where: { id: existing.customerId },
                data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) - existing.total },
              });
            }
          });
        }

        if (warehouse && existing.type === "PURCHASE_RETURN") {
          await prisma.$transaction(async (tx) => {
            await claimPendingApproval(tx, id);
            const inv = await tx.warehouseInventory.findUnique({
              where: { warehouseId_productId: { warehouseId: warehouse.id, productId: existing.productId } },
            });
            const available = inv?.quantity ?? 0;
            if (!inv || available < existing.quantity) {
              throw new Error("INSUFFICIENT_STOCK");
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

            const treasury = await ensureDefaultTreasury(tx, existing.companyId);
            const settlementNumber = await nextDocumentNumber(tx, "SETTLEMENT");
            const settlement = await tx.settlement.create({
              data: {
                companyId: existing.companyId,
                treasuryId: treasury.id,
                amount: existing.total,
                paymentMethod: "CASH",
                reason: `مرتجع مشتريات — ${id}`,
                direction: "ADDITION",
                status: "VERIFIED",
                collectedBy: actor.id,
                settlementNumber,
                returnTransactionId: id,
              },
            });
            await postTreasuryTransaction(tx, {
              companyId: existing.companyId,
              treasuryId: treasury.id,
              direction: "IN",
              voucherType: "RECEIPT",
              amount: existing.total,
              description: `رد مبلغ مرتجع مشتريات (RET-${id.slice(-6).toUpperCase()})`,
              partyType: "SETTLEMENT",
              settlementId: settlement.id,
              createdBy: actor.id,
              skipSideEffects: true,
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
          });
        }
      }
    }

    const updated = await prisma.returnTransaction.update({
      where: { id },
      data: {
        ...(status && { status }),
        ...(reason !== undefined && { reason }),
        ...(approvedWarehouseId && { warehouseId: approvedWarehouseId }),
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
    if (error instanceof Error && error.message === "INSUFFICIENT_STOCK") {
      return NextResponse.json({ error: "الكمية المتاحة لا تكفي لهذه العملية — لا يُسمح برصيد سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error instanceof Error && error.message === "NO_WAREHOUSE") {
      return NextResponse.json({ error: "لا يوجد مستودع رئيسي للشركة", code: "NO_WAREHOUSE" }, { status: 400 });
    }
    if (error instanceof Error && error.message === "ACCOUNT_CHART_MISSING") {
      return NextResponse.json({ error: "حساب الصندوق (1001) غير موجود لهذه الشركة", code: "ACCOUNT_CHART_MISSING" }, { status: 400 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "Return not found" }, { status: 404 });
    }
    console.error("Failed to update return:", error);
    return NextResponse.json({ error: "Failed to update return" }, { status: 500 });
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("returns", "delete");
    if (!actor) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { id } = await params;
    const existing = await prisma.returnTransaction.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Return not found" }, { status: 404 });
    }

    if (existing.status === "APPROVED" || existing.status === "COMPLETED") {
      await prisma.$transaction(async (tx) => {
        if (isSimpleReturn(existing)) {
          await reverseSimpleReturnEffects(tx, existing, actor.id);
          await tx.returnTransaction.delete({ where: { id } });
          return;
        }
        await reverseLegacyReturnTreasury(tx, existing, actor.id);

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
              throw new Error("INSUFFICIENT_STOCK");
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
            update: { balance: { increment: existing.total } },
            create: { customerId: existing.customerId, companyId: existing.companyId, balance: existing.total },
          });
          if (existing.type === "SALE_RETURN") {
            const debtBefore = await tx.customer.findUnique({
              where: { id: existing.customerId },
              select: { remainingDebt: true },
            });
            await tx.customer.update({
              where: { id: existing.customerId },
              data: { remainingDebt: (debtBefore?.remainingDebt ?? 0) + existing.total },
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
      });
    } else {
      await prisma.returnTransaction.delete({ where: { id } });
    }

    // Recalculate payment status for the parent order
    if (existing.salesOrderId) {
      await recalculatePaymentStatus(prisma, existing.salesOrderId);
    }

    return NextResponse.json({ message: "Return deleted" });
  } catch (error: unknown) {
    if (error instanceof Error && error.message === "INSUFFICIENT_STOCK") {
      return NextResponse.json({ error: "الكمية المتاحة لا تكفي لهذه العملية — لا يُسمح برصيد سالب", code: "INSUFFICIENT_STOCK" }, { status: 409 });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "Return not found" }, { status: 404 });
    }
    console.error("Failed to delete return:", error);
    return NextResponse.json({ error: "Failed to delete return" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
