import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { ownEngineerId } from "@/lib/engineer-scope";
import {
  distributeCustomerPaymentToOrders,
  ensureDefaultTreasury,
  postTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";

async function denyForeignCustomer(
  actor: { id?: string; role?: string } | null,
  customerId: string,
) {
  if ((actor as { role?: string })?.role !== "ENGINEER") return null;
  const mine = await ownEngineerId((actor as { id?: string })?.id);
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { engineerId: true },
  });
  if (!mine || customer?.engineerId !== mine) {
    return NextResponse.json(
      { error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" },
      { status: 403 },
    );
  }
  return null;
}

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("customers");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const denied = await denyForeignCustomer(user, id);
    if (denied) return denied;
    const payments = await prisma.customerPayment.findMany({
      where: { customerId: id },
      orderBy: { paymentDate: "desc" },
      include: {
        company: { select: { id: true, name: true } },
        treasury: { select: { id: true, name: true, code: true } },
      },
    });
    return NextResponse.json(payments);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Held outside the try so a duplicate that slipped past the pre-check — two
  // requests in flight at once — can still be answered with the first payment.
  let paymentKey: { customerId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("customers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const denied = await denyForeignCustomer(actor, id);
    if (denied) return denied;

    const body = await request.json();
    const { amount, paymentDate, notes, companyId } = body;
    // The save attempt this payment belongs to. A retried request carries the
    // same id: it is answered with the payment it already made, so the debt does
    // not move twice and a second receipt is not posted.
    const clientRequestId =
      typeof body.clientRequestId === "string" && body.clientRequestId.trim()
        ? body.clientRequestId.trim().slice(0, 120)
        : "";
    paymentKey = { customerId: id, clientRequestId };

    if (!amount || Number(amount) <= 0) {
      return NextResponse.json({ error: "المبلغ يجب أن يكون أكبر من صفر", code: "INVALID_AMOUNT" }, { status: 400 });
    }

    const customer = await prisma.customer.findUnique({ where: { id } });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }

    if (!companyId) {
      return NextResponse.json(
        { error: "اختر الشركة قبل تسجيل الدفعة، عشان التحصيل يتسجل في خزينتها", code: "COMPANY_REQUIRED" },
        { status: 400 },
      );
    }
    {
      const company = await prisma.company.findUnique({ where: { id: companyId } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
      }
    }

    // The customer list is shared across the group (client decision, 21/12), so
    // a customer is not "another company's record" — but the money is: the
    // collection is booked into a company's treasury and reduces that company's
    // balance. A user scoped to one company must not collect into another.
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json(
        { error: "التحصيل ده هيتسجل في شركة مش ضمن نطاق حسابك. اختار شركتك من قائمة الشركات.", code: "CROSS_COMPANY" },
        { status: 403 },
      );
    }

    if (clientRequestId) {
      const already = await prisma.customerPayment.findFirst({
        where: { customerId: id, clientRequestId },
      });
      if (already) return NextResponse.json(already, { status: 200 });
    }

    // A payment that only lowers the debt books no cash: the debt and the
    // treasury must move together, so the treasury and the way the money came
    // in are required, not inferred.
    const requestedTreasuryId = typeof body.treasuryId === "string" ? body.treasuryId.trim() : "";
    const paymentMethod = typeof body.paymentMethod === "string" ? body.paymentMethod.trim() : "";
    if (!requestedTreasuryId) {
      return NextResponse.json(
        { error: "اختر الخزينة اللي هتستلم المبلغ، عشان التحصيل يتسجل فيها", code: "TREASURY_REQUIRED" },
        { status: 400 },
      );
    }
    if (!paymentMethod) {
      return NextResponse.json(
        { error: "اختر طريقة الدفع (كاش، تحويل بنكي، شيك) قبل تسجيل الدفعة", code: "PAYMENT_METHOD_REQUIRED" },
        { status: 400 },
      );
    }

    const paymentAmount = Number(amount);
    // No floor clamp: any payment beyond the outstanding debt becomes money
    // under the customer's account (رصيد تحت الحساب) instead of being lost.
    const newRemaining = customer.remainingDebt - paymentAmount;
    const payDate = paymentDate ? new Date(paymentDate) : new Date();

    const payment = await auditTransaction(async (tx) => {
      // 1. Auto-distribute the payment across the customer's outstanding orders
      //    (FIFO by date). This updates each order's paidAmount + paymentStatus
      //    so every owning company's financial report reflects it immediately.
      const { applied, primaryCompanyId } = await distributeCustomerPaymentToOrders(
        tx, id, companyId || null, paymentAmount,
      );
      // The company the payment is attributed to: the user's selection if given,
      // otherwise the first order that absorbed the payment.
      const resolvedCompanyId = companyId || primaryCompanyId;
      let resolvedTreasuryId: string | null = requestedTreasuryId;

      if (!resolvedTreasuryId && resolvedCompanyId) {
        const def = await ensureDefaultTreasury(tx, resolvedCompanyId);
        resolvedTreasuryId = def.id;
      }
      // postTreasuryTransaction refuses a treasury from another company, so the
      // ownership check stays in one place.
      if (!resolvedTreasuryId) {
        throw new TreasuryError(
          "الدفعة لازم تتسجل في خزينة. اختر الخزينة وحاول تاني.",
          "TREASURY_REQUIRED",
          400,
        );
      }

      // 2. Update customer remaining debt
      // Decremented, not written from the value read before the transaction:
      // two payments arriving together each read the same debt and the second
      // wrote the same figure back, so the card kept more debt than the
      // statement's movements proved (a real 250 difference in a test round).
      await tx.customer.update({
        where: { id },
        data: {
          remainingDebt: { decrement: paymentAmount },
          lastPaymentDate: payDate,
        },
      });

      // 3. Update customer ledger for the resolved company
      if (resolvedCompanyId) {
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: id, companyId: resolvedCompanyId } },
          update: { balance: { decrement: paymentAmount } },
          create: { customerId: id, companyId: resolvedCompanyId, balance: -paymentAmount },
        });
      }

      // 4. Record the payment attributed to the resolved company.
      const record = await tx.customerPayment.create({
        data: {
          customerId: id,
          companyId: resolvedCompanyId || null,
          treasuryId: resolvedTreasuryId,
          clientRequestId: clientRequestId || null,
          amount: paymentAmount,
          paymentDate: payDate,
          notes: notes || null,
        },
      });

      // 5. Post receipt to treasury (skipSideEffects because payment & debt are already updated above)
      if (resolvedCompanyId && resolvedTreasuryId) {
        await postTreasuryTransaction(tx, {
          accounting: "skip",
          companyId: resolvedCompanyId,
          treasuryId: resolvedTreasuryId,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: paymentAmount,
          transactionDate: payDate,
          description: `تحصيل من العميل ${customer.name}${paymentMethod ? ` — ${paymentMethod}` : ""}${notes ? `: ${notes}` : ""}`,
          partyType: "CUSTOMER",
          customerId: id,
          customerPaymentId: record.id,
          createdBy: actor.id,
          skipSideEffects: true,
        });
      }

      // The receipt and its entry land together: cash in, receivable down.
      await postJournalEntry(tx, {
        companyId: resolvedCompanyId,
        date: payDate,
        description: `تحصيل من العميل ${customer.name}`,
        referenceType: "CUSTOMER_PAYMENT",
        referenceId: record.id,
        lines: [
          { accountId: await resolveAccountId(tx, resolvedCompanyId, "CASH"), debit: paymentAmount },
          { accountId: await resolveAccountId(tx, resolvedCompanyId, "CUSTOMER_RECEIVABLE"), credit: paymentAmount },
        ],
      });

      // Expose how much was actually applied to orders for transparency
      (record as Record<string, unknown>)._distributedToOrders =
        applied < paymentAmount - 0.001;

      return record;
    });

    return NextResponse.json(payment, { status: 201 });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002" && paymentKey?.clientRequestId) {
      const existing = await prisma.customerPayment.findFirst({
        where: { customerId: paymentKey.customerId, clientRequestId: paymentKey.clientRequestId },
      });
      if (existing) return NextResponse.json(existing, { status: 200 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    // A missing account or an unbalanced entry used to land in the generic
    // sentence below, so an accountant saw "try again" with no way forward.
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("[customer-payments] POST failed:", error);
    const detail = error instanceof Error ? error.message : "";
    return NextResponse.json(
      {
        error: `تعذر تسجيل التحصيل. لم يتسجل أي مبلغ.${detail ? ` السبب: ${detail}` : " أعد المحاولة، ولو تكرر أرسل لنا وقت المحاولة."}`,
        code: "FAILED",
      },
      { status: 500 },
    );
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
