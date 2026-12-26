import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { canActInTreasuryCompany } from "@/lib/company-scope";
import {
  TreasuryError,
  reverseTreasuryTransaction,
  softDeleteTreasuryTransaction,
  editTreasuryTransaction,
  voucherEffectCompanyId,
  writeTreasuryAudit,
} from "@/lib/treasury";


/**
 * A receipt that carries a customer's collection is half of one fact.
 *
 * The payment owns the voucher: deleting the voucher alone took the cash out of
 * the treasury and its entry out of the ledger while the party's balance kept
 * the collection — or, in the other order, put the money back on a card whose
 * movement was already gone. Both directions leave a balance nothing can prove.
 * The refusal is the same in the edit and the delete path, and it says where the
 * payment is really undone.
 */
async function voucherCarriesPayment(existing: { customerPaymentId?: string | null; supplierPaymentId?: string | null }) {
  // The link is only a refusal while the payment is really there. A supplier was
  // deleted with his payment already gone, and the voucher stayed stuck behind a
  // guard that pointed at a payment nobody could open.
  if (existing.customerPaymentId) {
    const payment = await prisma.customerPayment.findUnique({
      where: { id: existing.customerPaymentId },
      select: { id: true },
    });
    if (payment) {
      return {
        error: "السند ده مربوط بدفعة عميل. احذف الدفعة من كشف حساب العميل — الحذف من هناك بيشيل السند والقيد ورصيد العميل مع بعض، ولو حذفت السند من هنا لوحده الرصيد هيفضل معلّق بلا حركة.",
        code: "VOUCHER_HAS_PAYMENT",
      };
    }
  }
  if (existing.supplierPaymentId) {
    const payment = await prisma.supplierPayment.findUnique({
      where: { id: existing.supplierPaymentId },
      select: { id: true },
    });
    if (payment) {
      return {
        error: "السند ده مربوط بدفعة مورد. احذف الدفعة من كشف حساب المورد — الحذف من هناك بيشيل السند والقيد ورصيد المورد مع بعض، ولو حذفت السند من هنا لوحده الرصيد هيفضل معلّق بلا حركة.",
        code: "VOUCHER_HAS_PAYMENT",
      };
    }
  }
  return null;
}

/**
 * A voucher whose party has been archived.
 *
 * Deleting the voucher hands the amount back to the party's balance. When that
 * party is archived the money lands on a row no list shows, which is exactly how
 * a deleted customer was left carrying a balance the screens could not reach.
 * The archive is reversible, so the answer is to bring the party back first.
 */
async function voucherPartyArchived(existing: {
  customerId?: string | null;
  supplierId?: string | null;
  amount: number;
}) {
  if (existing.customerId) {
    const customer = await prisma.customer.findUnique({
      where: { id: existing.customerId },
      select: { name: true, isActive: true },
    });
    if (customer && customer.isActive === false) {
      return {
        error: `السند ده على العميل «${customer.name}» وهو مؤرشف. حذف السند بيرجّع ${existing.amount.toFixed(2)} ج.م على رصيده، والصف مؤرشف ومش ظاهر في قايمة العملاء — رجّع العميل من فلتر «المؤرشفون» الأول، أو احذف الحركة من كشف حسابه.`,
        code: "VOUCHER_PARTY_ARCHIVED",
      };
    }
  }
  if (existing.supplierId) {
    const supplier = await prisma.supplier.findUnique({
      where: { id: existing.supplierId },
      select: { name: true, isActive: true },
    });
    if (supplier && supplier.isActive === false) {
      return {
        error: `السند ده على المورد «${supplier.name}» وهو مؤرشف. حذف السند بيرجّع ${existing.amount.toFixed(2)} ج.م على رصيده، والصف مؤرشف ومش ظاهر في قايمة الموردين — رجّع المورد من فلتر «المؤرشفون» الأول، أو احذف الحركة من كشف حسابه.`,
        code: "VOUCHER_PARTY_ARCHIVED",
      };
    }
  }
  return null;
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { id } = await params;
  const tx = await prisma.treasuryTransaction.findUnique({
    where: { id },
    include: {
      treasury: { select: { id: true, name: true, code: true, type: true, currency: true } },
      company: { select: { id: true, name: true, nameAr: true, address: true, phone: true } },
      customer: { select: { id: true, name: true, phone: true } },
      supplier: { select: { id: true, name: true, phone: true } },
      employee: { select: { id: true, code: true, fullName: true, fullNameAr: true, phone: true } },
      advance: { select: { id: true, amount: true, status: true } },
      loan: { select: { id: true, totalAmount: true, status: true } },
      investor: { select: { id: true, name: true, phone: true } },
      contract: {
        select: {
          id: true,
          contractNumber: true,
          contractType: true,
          value: true,
          amountPaid: true,
          customer: { select: { id: true, name: true } },
        },
      },
      expenseCategory: { select: { id: true, name: true } },
      createdByUser: { select: { id: true, name: true } },
      postedByUser: { select: { id: true, name: true } },
    },
  });

  if (!tx) {
    return NextResponse.json({ error: "الحركة غير موجودة", code: "NOT_FOUND" }, { status: 404 });
  }
  if (!canActInTreasuryCompany(user, tx.companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
  }

  const reversal = await prisma.treasuryTransaction.findFirst({
    where: { reversedTransactionId: id, isDeleted: false },
    select: { id: true, voucherNumber: true },
  });

  // A reversal whose original was deleted is the only half left of its pair.
  // Deleting it takes it alone and puts its effect back in the balance, so the
  // screen has to say that instead of promising a zero-effect pair delete.
  const reversalOriginal = tx.reversedTransactionId
    ? await prisma.treasuryTransaction.findUnique({
        where: { id: tx.reversedTransactionId },
        select: { id: true, voucherNumber: true, isDeleted: true },
      })
    : null;
  const reversalOriginalDeleted = Boolean(tx.reversedTransactionId && (!reversalOriginal || reversalOriginal.isDeleted));

  const auditRows = await prisma.treasuryTransactionAudit.findMany({
    where: { transactionId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const actorIds = [...new Set(auditRows.map((a) => a.actorId))];
  const actors = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, name: true },
      })
    : [];
  const actorNames = new Map(actors.map((a) => [a.id, a.name]));
  const audits = auditRows.map((a) => ({
    ...a,
    actorName: actorNames.get(a.actorId) || a.actorId,
  }));

  return NextResponse.json({
    ...tx,
    isReversed: Boolean(reversal),
    reversedByVoucherNumber: reversal?.voucherNumber ?? null,
    reversalOriginalDeleted,
    reversalOriginalVoucherNumber: reversalOriginal?.voucherNumber ?? null,
    audits,
  });
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "add");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const action = body.action || "reverse";

    const existing = await prisma.treasuryTransaction.findUnique({
      where: { id },
      select: { id: true, companyId: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "الحركة غير موجودة", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActInTreasuryCompany(actor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }

    if (action === "reverse") {
      if (body.reason !== undefined && typeof body.reason !== "string") {
        return NextResponse.json({ error: "سبب العكس يجب أن يكون نصاً", code: "INVALID_REASON" }, { status: 400 });
      }
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!reason) {
        return NextResponse.json({ error: "سبب العكس مطلوب", code: "REVERSE_REASON_REQUIRED" }, { status: 400 });
      }
      const reversal = await auditTransaction(async (tx) => {
        const rev = await reverseTreasuryTransaction(tx, id, actor.id, reason);
        await writeTreasuryAudit(tx, {
          transactionId: id,
          companyId: voucherEffectCompanyId(existing),
          action: "REVERSE",
          actorId: actor.id,
          reason: reason || null,
          oldValues: { status: "POSTED" },
          newValues: { reversalVoucherNumber: (rev as { voucherNumber?: string }).voucherNumber },
        });
        return rev;
      });
      return NextResponse.json(reversal, { status: 201 });
    }

    return NextResponse.json({ error: "إجراء غير معروف", code: "INVALID_ACTION" }, { status: 400 });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

async function PATCH__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "edit");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    // A full snapshot: the log keeps what the voucher was, not only its id.
    const existing = await prisma.treasuryTransaction.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        treasuryId: true,
        voucherNumber: true,
        voucherType: true,
        direction: true,
        amount: true,
        description: true,
        transactionDate: true,
        partyType: true,
        status: true,
        customerPaymentId: true,
        supplierPaymentId: true,
      },
    });
    if (!existing) return NextResponse.json({ error: "الحركة غير موجودة", code: "NOT_FOUND" }, { status: 404 });

    // A receipt that carries a customer's collection is half of one fact. The
    // treasury screen used to delete the voucher and its entry while the
    // customer's balance kept the collection: 400 came off the debt, the
    // voucher went, and the card was left with money no movement explained.
    // The payment owns the voucher, so the payment is where it is undone.
    const carriesPayment = await voucherCarriesPayment(existing);
    if (carriesPayment) return NextResponse.json(carriesPayment, { status: 409 });
    if (!canActInTreasuryCompany(actor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    claimAudit("TreasuryTransaction");
    const updated = await auditTransaction(async (tx) => {
      const after = await editTreasuryTransaction(tx, id, actor.id, body);
      await recordAudit(tx, { entity: "TreasuryTransaction", entityId: id, action: "UPDATE", before: existing, after });
      return after;
    });
    return NextResponse.json(updated);
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("treasury", "delete");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reason = typeof body.reason === "string" ? body.reason : "";
    // A full snapshot: the log keeps what the voucher was, not only its id.
    const existing = await prisma.treasuryTransaction.findUnique({
      where: { id },
      select: {
        id: true,
        companyId: true,
        treasuryId: true,
        voucherNumber: true,
        voucherType: true,
        direction: true,
        amount: true,
        description: true,
        transactionDate: true,
        partyType: true,
        status: true,
        customerId: true,
        supplierId: true,
        customerPaymentId: true,
        supplierPaymentId: true,
      },
    });
    if (!existing) return NextResponse.json({ error: "الحركة غير موجودة", code: "NOT_FOUND" }, { status: 404 });
    if (!canActInTreasuryCompany(actor, existing.companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    // The refusal belongs in the delete path itself: it was written into the
    // edit path only, so the treasury screen deleted a voucher that carried a
    // customer's payment and left the card with money no movement explained.
    const carriesPayment = await voucherCarriesPayment(existing);
    if (carriesPayment) return NextResponse.json(carriesPayment, { status: 409 });
    const archivedParty = await voucherPartyArchived(existing);
    if (archivedParty) return NextResponse.json(archivedParty, { status: 409 });
    // Deleting a historical voucher can recompute the running balance on many
    // later rows. Give it the same budget as settlement unverify (also calls
    // softDeleteTreasuryTransaction). A timeout still rolls back the whole delete.
    const deleted = await auditTransaction(
      async (tx) => {
        claimAudit("TreasuryTransaction");
        const result = await softDeleteTreasuryTransaction(tx, id, actor.id, reason);
        await recordAudit(tx, { entity: "TreasuryTransaction", entityId: id, action: "DELETE", before: existing });
        return result;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    return NextResponse.json({ ok: true, transaction: deleted });
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
