import { withApiErrors, authFailure } from "@/lib/api-errors";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import {
  allocationFor,
  paymentStatusAfter,
  pickOldestOpenOrder,
} from "@/lib/supplier-payment-allocation";
import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("suppliers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const supplier = await prisma.supplier.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!supplier) {
      return NextResponse.json({ error: "المورد غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    const foreignSupplier = crossCompanyResponse(user as CompanyScopedActor, supplier.companyId);
    if (foreignSupplier) return foreignSupplier;

    const payments = await prisma.supplierPayment.findMany({
      where: { supplierId: id },
      orderBy: { paymentDate: "desc" },
      include: {
        company: { select: { id: true, name: true } },
        treasury: { select: { id: true, name: true, code: true } },
      },
    });
    return NextResponse.json(payments);
  } catch (error) {
    console.error("[supplier-payments] GET failed:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Held outside the try so a duplicate that slipped past the pre-check — two
  // requests in flight at once — can still be answered with the first payment.
  let paymentKey: { supplierId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("suppliers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const body = await request.json();
    const { amount, paymentDate, paymentMethod, docNumber, notes, companyId } = body;
    // A retried request carries the same id: it is answered with the payment it
    // already made, so the supplier is not paid twice and no second receipt is
    // posted to the treasury.
    const clientRequestId =
      typeof body.clientRequestId === "string" && body.clientRequestId.trim()
        ? body.clientRequestId.trim().slice(0, 120)
        : "";
    paymentKey = { supplierId: id, clientRequestId };
    if (clientRequestId) {
      const already = await prisma.supplierPayment.findFirst({
        where: { supplierId: id, clientRequestId },
        include: {
          company: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });
      if (already) return NextResponse.json(already, { status: 200 });
    }

    const paymentAmount = Number(amount);
    if (!paymentAmount || paymentAmount <= 0 || isNaN(paymentAmount)) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 }
      );
    }

    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: { company: true },
    });
    if (!supplier) {
      return NextResponse.json({ error: "المورد غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }

    const foreignSupplier = crossCompanyResponse(actor as CompanyScopedActor, supplier.companyId);
    if (foreignSupplier) return foreignSupplier;
    const foreignTarget = crossCompanyResponse(actor as CompanyScopedActor, companyId as string | null);
    if (foreignTarget) return foreignTarget;

    const resolvedCompanyId = companyId || supplier.companyId;
    const payDate = paymentDate ? new Date(paymentDate) : new Date();
    const method = typeof paymentMethod === "string" ? paymentMethod.trim() : "CASH";

    // Paying an order that already carries its payment is the same payment
    // arriving twice: the cash left once, so a retry lands on the existing row
    // instead of failing on the order's unique link or paying again.
    const requestedOrderId =
      typeof body.purchaseOrderId === "string" && body.purchaseOrderId ? body.purchaseOrderId : null;
    if (requestedOrderId) {
      const existingPayment = await prisma.supplierPayment.findUnique({
        where: { purchaseOrderId: requestedOrderId },
        select: { id: true, amount: true, treasuryId: true, paymentDate: true, purchaseOrderId: true },
      });
      if (existingPayment && Math.abs(Number(existingPayment.amount) - paymentAmount) < 0.005) {
        return NextResponse.json({ ...existingPayment, idempotent: true }, { status: 200 });
      }
      if (existingPayment) {
        return NextResponse.json(
          {
            error: `الأمر ده عليه دفعة مسجلة بمبلغ ${existingPayment.amount} ج.م بالفعل. عدّل الدفعة من شاشة المشتريات بدل تسجيل دفعة تانية.`,
            code: "ORDER_ALREADY_PAID",
            existingPaymentId: existingPayment.id,
          },
          { status: 409 },
        );
      }
    }

    const payment = await auditTransaction(async (tx) => {
      let resolvedTreasuryId: string | null =
        typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null;

      resolvedTreasuryId = await validateTreasuryForCompany(tx, resolvedTreasuryId, resolvedCompanyId || null);

      if (resolvedCompanyId && !resolvedTreasuryId && method !== "CREDIT") {
        const def = await ensureDefaultTreasury(tx, resolvedCompanyId);
        resolvedTreasuryId = def.id;
      }

      // A payment on account pays the oldest open purchase order first (the
      // owner's policy). An explicit purchaseOrderId in the body still wins, so
      // a payment made from the order screen keeps pointing at that order.
      let linkedPurchaseOrderId: string | null =
        typeof body.purchaseOrderId === "string" && body.purchaseOrderId ? body.purchaseOrderId : null;
      // The order named in the request is the only one the second step below may
      // move. When the payment is allocated automatically, that step already
      // added the amount, and running the second block on the same order added
      // it a second time: a 400 payment on a 1000 order marked the order 800
      // paid while only 400 had left the treasury.
      const explicitOrderId = linkedPurchaseOrderId;
      if (!linkedPurchaseOrderId) {
        const openOrders = await tx.purchaseOrder.findMany({
          where: {
            supplierId: id,
            ...(resolvedCompanyId ? { companyId: resolvedCompanyId } : {}),
            status: { notIn: ["DRAFT", "CANCELLED"] },
            // purchaseOrderId is unique on SupplierPayment: an order that
            // already carries a payment cannot take a second link.
            payments: { none: {} },
          },
          orderBy: [{ orderDate: "asc" }, { createdAt: "asc" }],
          take: 50,
          select: { id: true, total: true, paidAmount: true },
        });
        const target = pickOldestOpenOrder(openOrders);
        if (target) {
          const allocated = allocationFor(target, paymentAmount);
          if (allocated > 0) {
            await tx.purchaseOrder.update({
              where: { id: target.id },
              data: {
                paidAmount: Number(target.paidAmount) + allocated,
                paymentStatus: paymentStatusAfter(target, allocated),
              },
            });
            linkedPurchaseOrderId = target.id;
          }
        }
      }

      // An order named in the request is paid by this voucher, so its own
      // paid amount and status move with it. Without this, paying an invoice
      // from the order screen left the invoice marked unpaid while the cash
      // had already left the treasury and the ledger showed it settled.
      if (explicitOrderId) {
        const explicitOrder = await tx.purchaseOrder.findUnique({
          where: { id: explicitOrderId },
          select: { id: true, total: true, paidAmount: true, paymentStatus: true },
        });
        if (explicitOrder) {
          const outstanding = Math.max(0, Number(explicitOrder.total) - Number(explicitOrder.paidAmount ?? 0));
          const allocated = Math.min(paymentAmount, outstanding);
          if (allocated > 0) {
            await tx.purchaseOrder.update({
              where: { id: explicitOrder.id },
              data: {
                paidAmount: Number(explicitOrder.paidAmount ?? 0) + allocated,
                paymentStatus: paymentStatusAfter(explicitOrder, allocated),
              },
            });
          }
        }
      }

      const created = await tx.supplierPayment.create({
        data: {
          supplierId: id,
          companyId: resolvedCompanyId || null,
          treasuryId: resolvedTreasuryId,
          clientRequestId: clientRequestId || null,
          purchaseOrderId: linkedPurchaseOrderId,
          amount: paymentAmount,
          paymentDate: payDate,
          paymentMethod: method,
          docNumber: typeof docNumber === "string" ? docNumber.trim() : null,
          notes: typeof notes === "string" ? notes.trim() : null,
        },
        include: {
          company: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });

      if (resolvedCompanyId && resolvedTreasuryId) {
        await postTreasuryTransaction(tx, {
          accounting: "skip",
          companyId: resolvedCompanyId,
          treasuryId: resolvedTreasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: paymentAmount,
          transactionDate: payDate,
          description: notes
            ? `دفعة للمورد ${supplier.name}: ${notes}`
            : `دفعة للمورد ${supplier.name}`,
          partyType: "SUPPLIER",
          supplierId: id,
          supplierPaymentId: created.id,
          createdBy: actor.id,
          skipSideEffects: true,
          allowNegativeOverride: false,
          ...readOverdraftConfirmation(body),
        });
      }

      // The payment and its entry land together: the supplier's balance down,
      // the cash that left the treasury out.
      if (resolvedCompanyId) {
        await postJournalEntry(tx, {
          companyId: resolvedCompanyId,
          date: payDate,
          description: `دفعة للمورد ${supplier.name}`,
          referenceType: "SUPPLIER_PAYMENT",
          referenceId: created.id,
          lines: [
            { accountId: await resolveAccountId(tx, resolvedCompanyId, "SUPPLIER_PAYABLE"), debit: paymentAmount },
            { accountId: await resolveAccountId(tx, resolvedCompanyId, "CASH"), credit: paymentAmount },
          ],
        });
      }

      return created;
    });

    return NextResponse.json(payment, { status: 201 });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002" && paymentKey?.clientRequestId) {
      const existing = await prisma.supplierPayment.findFirst({
        where: { supplierId: paymentKey.supplierId, clientRequestId: paymentKey.clientRequestId },
        include: {
          company: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });
      if (existing) return NextResponse.json(existing, { status: 200 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[supplier-payments] POST failed:", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
