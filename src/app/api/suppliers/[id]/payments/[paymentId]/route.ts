import { withApiErrors, authFailure } from "@/lib/api-errors";
import {
  assertTreasuryMovementPeriodOpen,
  ensureDefaultTreasury,
  postTreasuryTransaction,
  reverseTreasuryTransaction,
  softDeleteTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction, recordAudit } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";


function purchasePaymentStatus(paidAmount: number, total: number): "PENDING" | "PARTIAL" | "PAID" {
  if (total > 0 && paidAmount >= total) return "PAID";
  if (paidAmount > 0) return "PARTIAL";
  return "PENDING";
}

async function loadPayment(paymentId: string, supplierId: string) {
  const payment = await prisma.supplierPayment.findUnique({
    where: { id: paymentId },
    select: {
      id: true,
      supplierId: true,
      companyId: true,
      purchaseOrderId: true,
      amount: true,
      paymentDate: true,
      paymentMethod: true,
      docNumber: true,
      notes: true,
      purchaseOrder: { select: { id: true, total: true } },
    },
  });
  return payment && payment.supplierId === supplierId ? payment : null;
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const actor = await requireAction("suppliers", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, paymentId } = await params;
    const body = await request.json();
    const { amount, paymentDate, paymentMethod, docNumber, notes, companyId } = body;

    const paymentAmount = Number(amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      return NextResponse.json(
        { error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" },
        { status: 400 },
      );
    }

    const payment = await loadPayment(paymentId, id);
    if (!payment) {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }

    const purchaseTotal = Math.max(0, Number(payment.purchaseOrder?.total) || 0);
    if (payment.purchaseOrderId && paymentAmount > purchaseTotal + 0.001) {
      return NextResponse.json(
        {
          error: "المبلغ أكبر من إجمالي فاتورة الشراء المرتبطة",
          code: "EXCEEDS_INVOICE_TOTAL",
        },
        { status: 400 },
      );
    }

    const newCompanyId =
      companyId === undefined ? payment.companyId : companyId ? String(companyId) : null;
    if (newCompanyId && newCompanyId !== payment.companyId) {
      const company = await prisma.company.findUnique({
        where: { id: newCompanyId },
        select: { id: true },
      });
      if (!company) {
        return NextResponse.json(
          { error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" },
          { status: 404 },
        );
      }
    }

    const nextDate = paymentDate ? new Date(paymentDate) : payment.paymentDate;
    if (Number.isNaN(nextDate.getTime())) {
      return NextResponse.json({ error: "تاريخ الدفعة غير صالح", code: "INVALID_DATE" }, { status: 400 });
    }
    const nextMethod =
      typeof paymentMethod === "string" && paymentMethod.trim()
        ? paymentMethod.trim()
        : payment.paymentMethod;
    const nextDocNumber =
      docNumber === undefined
        ? payment.docNumber
        : typeof docNumber === "string" && docNumber.trim()
          ? docNumber.trim()
          : null;
    const nextNotes =
      notes === undefined
        ? payment.notes
        : typeof notes === "string" && notes.trim()
          ? notes.trim()
          : null;
    const actorId = (actor as { id?: string }).id ?? "";

    const updated = await auditTransaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({
        where: { id },
        select: { id: true, name: true },
      });

      // The payment row, its treasury voucher and its journal entry are one
      // movement. Editing the row alone left the voucher posted at the old
      // amount, so the supplier statement and the cash book disagreed and the
      // gap grew with every edit. A financial change now reverses the old
      // voucher and posts a new one in the same transaction, the way an
      // investor payment already does.
      const linked = await tx.treasuryTransaction.findFirst({
        where: { supplierPaymentId: paymentId, isDeleted: false },
        select: {
          id: true,
          status: true,
          reversedTransactionId: true,
          treasuryId: true,
          companyId: true,
        },
      });

      const financialChanged =
        Math.abs(Number(payment.amount) - paymentAmount) > 0.005 ||
        (newCompanyId ?? payment.companyId) !== payment.companyId;

      if (!linked || !financialChanged) {
        const record = await tx.supplierPayment.update({
          where: { id: paymentId },
          data: {
            amount: paymentAmount,
            paymentDate: nextDate,
            paymentMethod: nextMethod,
            docNumber: nextDocNumber,
            notes: nextNotes,
            companyId: newCompanyId,
          },
          include: { company: { select: { id: true, name: true } } },
        });

        // A date or note change still has to reach the voucher, or the cash
        // book keeps showing the old one.
        if (linked) {
          const sameDescription = nextNotes
            ? `دفعة للمورد ${supplier?.name ?? ""}: ${nextNotes}`
            : `دفعة للمورد ${supplier?.name ?? ""}`;
          await tx.treasuryTransaction.update({
            where: { id: linked.id },
            data: { transactionDate: nextDate, description: sameDescription },
          });
        }

        if (payment.purchaseOrderId) {
          await tx.purchaseOrder.update({
            where: { id: payment.purchaseOrderId },
            data: {
              paidAmount: paymentAmount,
              paymentStatus: purchasePaymentStatus(paymentAmount, purchaseTotal),
            },
          });
        }

        return record;
      }

      if (linked.status !== "POSTED" || linked.reversedTransactionId) {
        throw new TreasuryError(
          "الدفعة مرتبطة بسند غير مرحّل أو معكوس — سجّل دفعة جديدة بدل تعديلها",
          "TX_NOT_EDITABLE",
          409,
        );
      }

      const description = nextNotes
        ? `دفعة للمورد ${supplier?.name ?? ""}: ${nextNotes}`
        : `دفعة للمورد ${supplier?.name ?? ""}`;

      // An edit moves money, so it answers to the same rule as the treasury
      // screen: a movement inside a payroll period that carries a locked run
      // is not editable.
      await assertTreasuryMovementPeriodOpen(tx, linked.id, "تعديل");

      // Reversing posts the counter voucher, removes the old payment row and
      // drops its journal entry, so the cash that left at the old amount comes
      // back before the corrected amount leaves.
      await reverseTreasuryTransaction(tx, linked.id, actorId, "تعديل دفعة مورد");

      let nextTreasuryId = linked.treasuryId;
      if (newCompanyId && newCompanyId !== payment.companyId) {
        nextTreasuryId =
          (await validateTreasuryForCompany(tx, null, newCompanyId)) ??
          (await ensureDefaultTreasury(tx, newCompanyId)).id;
      }

      const created = await tx.supplierPayment.create({
        data: {
          supplierId: id,
          companyId: newCompanyId,
          treasuryId: nextTreasuryId,
          purchaseOrderId: payment.purchaseOrderId,
          amount: paymentAmount,
          paymentDate: nextDate,
          paymentMethod: nextMethod,
          docNumber: nextDocNumber,
          notes: nextNotes,
        },
        include: {
          company: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });

      if (newCompanyId && nextTreasuryId) {
        await postTreasuryTransaction(tx, {
          accounting: "skip",
          companyId: newCompanyId,
          treasuryId: nextTreasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount: paymentAmount,
          transactionDate: nextDate,
          description,
          partyType: "SUPPLIER",
          supplierId: id,
          supplierPaymentId: created.id,
          purchaseOrderId: payment.purchaseOrderId ?? undefined,
          createdBy: actorId,
          skipSideEffects: true,
          allowNegativeOverride: false,
        });

        await postJournalEntry(tx, {
          companyId: newCompanyId,
          date: nextDate,
          description,
          referenceType: "SUPPLIER_PAYMENT",
          referenceId: created.id,
          lines: [
            { accountId: await resolveAccountId(tx, newCompanyId, "SUPPLIER_PAYABLE"), debit: paymentAmount },
            { accountId: await resolveAccountId(tx, newCompanyId, "CASH"), credit: paymentAmount },
          ],
        });
      }

      if (payment.purchaseOrderId) {
        await tx.purchaseOrder.update({
          where: { id: payment.purchaseOrderId },
          data: {
            paidAmount: paymentAmount,
            paymentStatus: purchasePaymentStatus(paymentAmount, purchaseTotal),
          },
        });
      }

      return created;
    }, { timeout: 20000 });

    return NextResponse.json(updated);
  } catch (error) {
    // The locked-period refusal is an answer, not a failure: keep its message
    // and status instead of flattening it into "try again".
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json(
      { error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" },
      { status: traceError("[supplier-payments:PUT] failed", error) },
    );
  }
}

async function DELETE__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  try {
    const actor = await requireAction("suppliers", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id, paymentId } = await params;
    const payment = await loadPayment(paymentId, id);
    if (!payment) {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }

    const reason = (await (async () => {
      const body = await _request.json().catch(() => ({}));
      return typeof (body as { reason?: string })?.reason === "string" ? (body as { reason: string }).reason : "";
    })());

    await auditTransaction(async (tx) => {
      // The payment, its voucher and its entry are one movement. Deleting the
      // row alone left the cash out of the treasury and the entry in the books,
      // which is the worst of both: the books say money left and the treasury
      // says it did not. The audit row keeps the payment's own values, because
      // the row itself is about to go (Momen, 26/12).
      await recordAudit(tx, {
        entity: "SupplierPayment",
        entityId: paymentId,
        action: "DELETE",
        companyId: (payment as { companyId?: string | null }).companyId ?? null,
        before: payment,
        after: { reason },
      });
      const linked = await tx.treasuryTransaction.findFirst({
        where: { supplierPaymentId: paymentId, isDeleted: false },
        select: { id: true },
      });
      if (linked) {
        await softDeleteTreasuryTransaction(
          tx,
          linked.id,
          (actor as { id?: string }).id ?? "",
          reason || `حذف دفعة المورد ${payment.amount}`,
        );
      }
      // The entry is not deleted: softDeleteTreasuryTransaction above closes it
      // out with a reversal entry that carries the reason, so the ledger keeps
      // the payment and its reversal side by side.
      // softDeleteTreasuryTransaction already removes the payment row it is
      // linked to, so a plain delete here threw P2025, the catch turned it into
      // «الدفعة غير موجودة», and the whole transaction rolled back: the delete
      // could never succeed. deleteMany is the same removal without the throw.
      await tx.supplierPayment.deleteMany({ where: { id: paymentId } });

      if (payment.purchaseOrderId) {
        await tx.purchaseOrder.update({
          where: { id: payment.purchaseOrderId },
          data: { paidAmount: 0, paymentStatus: "PENDING" },
        });
      }
    });

    return NextResponse.json({ message: "تم الحذف" });
  } catch (error) {
    // A refusal has to read like a refusal: the guard's Arabic message names the
    // locked period, while the generic answer left the user guessing.
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json(
        { error: "الدفعة غير موجودة", code: "PAYMENT_NOT_FOUND" },
        { status: 404 },
      );
    }
    return NextResponse.json(
      { error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" },
      { status: traceError("[supplier-payments:DELETE] failed", error) },
    );
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
