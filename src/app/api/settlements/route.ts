import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseDayStart, parseDayEnd } from "@/lib/date-input";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifySettlementPendingVerification } from "@/lib/notifications";
import { sanitizePaymentMethod } from "@/lib/payment-method";
import { traceError } from "@/lib/prisma-errors";
import { nextDocumentNumber } from "@/lib/document-number";
import { postTreasuryTransaction, ensureDefaultTreasury } from "@/lib/treasury";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { postJournalEntry, AccountingError, resolveAccountId } from "@/lib/accounting/journal";

import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("settlements");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor, searchParams.get("companyId"));

    // The screen's filters belong in the query: the list used to arrive whole
    // and get filtered in the browser, so the count above it described the rows
    // that happened to be loaded.
    const q = (searchParams.get("q") ?? "").trim();
    const status = (searchParams.get("status") ?? "").trim();
    const from = parseDayStart(searchParams.get("from"));
    const to = parseDayEnd(searchParams.get("to"));
    const settlements = await prisma.settlement.findMany({
      where: {
        ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
        ...(status ? { status: status as never } : {}),
        ...(from || to
          ? {
              createdAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
        ...(q
          ? {
              OR: [
                { settlementNumber: { contains: q, mode: "insensitive" as const } },
                { reason: { contains: q, mode: "insensitive" as const } },
                { customer: { name: { contains: q, mode: "insensitive" as const } } },
              ],
            }
          : {}),
      },
      include: {
        company: true,
        customer: true,
        engineer: true,
        collector: true,
        verifier: true,
        treasuryTransaction: { select: { id: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(settlements);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  /** Set once the request names a client id, so a race answers like a repeat. */
  let idempotentKey: { companyId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("settlements", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();

    // One settlement per save attempt: a repeated submit gets the settlement it
    // already made instead of moving the treasury a second time.
    const clientRequestId =
      typeof body.clientRequestId === "string" && body.clientRequestId.trim() ? body.clientRequestId.trim().slice(0, 120) : "";

    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "المبلغ يجب أن يكون رقمًا أكبر من صفر", code: "AMOUNT_INVALID" }, { status: 400 });
    }
    if (!body.companyId || !body.reason || String(body.reason).trim() === "") {
      return NextResponse.json({ error: "الشركة والسبب مطلوبان", code: "SETTLEMENT_FIELDS_REQUIRED" }, { status: 400 });
    }
    const paymentMethod = sanitizePaymentMethod(body.paymentMethod);
    if (!paymentMethod) {
      return NextResponse.json({ error: "طريقة الدفع غير صالحة (كاش أو أجل فقط)", code: "PAYMENT_METHOD_INVALID" }, { status: 400 });
    }

    const direction = body.direction === "SUBTRACTION" ? "SUBTRACTION" : "ADDITION";
    if (body.direction && !["ADDITION", "SUBTRACTION"].includes(body.direction)) {
      return NextResponse.json({ error: "اتجاه التسوية غير صالح", code: "DIRECTION_INVALID" }, { status: 400 });
    }

    // The collector is whoever is creating the record unless stated otherwise.
    const collectedBy: string =
      typeof body.collectedBy === "string" && body.collectedBy !== "" ? body.collectedBy : actor.id;
    const collectorExists = await prisma.user.findUnique({ where: { id: collectedBy }, select: { id: true, name: true } });
    if (!collectorExists) {
      return NextResponse.json({ error: "المستخدم المُحصِّل غير موجود", code: "USER_NOT_FOUND" }, { status: 400 });
    }

    const company = await prisma.company.findUnique({ where: { id: body.companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }

    if (clientRequestId) {
      idempotentKey = { companyId: body.companyId, clientRequestId };
      const already = await prisma.settlement.findFirst({ where: idempotentKey });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true }, { status: 200 });
      }
    }
    if (body.customerId) {
      const customer = await prisma.customer.findUnique({ where: { id: body.customerId }, select: { id: true } });
      if (!customer) {
        return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
      }
    }
    if (body.engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: body.engineerId }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }

    // One action: the settlement moves the treasury and posts its own entry as
    // it is created. There is no verification stage to wait for and no second
    // user in the path. The difference between what was collected and what was
    // counted is the settlement difference, and that is what the entry carries.
    claimAudit("Settlement");

    const settlement = await auditTransaction(async (tx) => {
      const settlementNumber = await nextDocumentNumber(tx, "SETTLEMENT");
      const created = await tx.settlement.create({
        data: {
          companyId: body.companyId,
          clientRequestId: idempotentKey ? idempotentKey.clientRequestId : null,
          customerId: body.customerId || null,
          engineerId: body.engineerId || null,
          amount,
          paymentMethod,
          reason: body.reason,
          direction,
          status: "VERIFIED",
          collectedBy,
          verifiedBy: actor.id,
          settlementNumber,
        },
        include: {
          company: true,
          customer: true,
          engineer: true,
          collector: true,
        },
      });

      const treasuryId = typeof body.treasuryId === "string" && body.treasuryId
        ? body.treasuryId
        : (await ensureDefaultTreasury(tx, body.companyId)).id;

      await postTreasuryTransaction(tx, {
        accounting: "skip",
        companyId: body.companyId,
        treasuryId,
        direction: direction === "SUBTRACTION" ? "OUT" : "IN",
        voucherType: direction === "SUBTRACTION" ? "PAYMENT" : "RECEIPT",
        amount,
        transactionDate: body.settlementDate ? new Date(String(body.settlementDate)) : new Date(),
        description: `تسوية ${settlementNumber} — ${String(body.reason)}`,
        partyType: "SETTLEMENT",
        settlementId: created.id,
        createdBy: actor.id,
        skipSideEffects: true,
        ...readOverdraftConfirmation(body),
      });

      // Dr فروق التسويات النقدية / Cr الصندوق when money is short, the other
      // way round when it is over.
      const [differenceAccount, cashAccount] = await Promise.all([
        tx.account.findFirst({ where: { companyId: body.companyId, code: "5900" }, select: { id: true } }),
        tx.account.findFirst({ where: { companyId: body.companyId, code: "1001" }, select: { id: true } }),
      ]);
      if (!differenceAccount || !cashAccount) {
        throw new AccountingError(
          `مش هنقدر نسجل التسوية في الدفاتر لأن دليل الحسابات ناقص (${!differenceAccount ? "5900 فروق التسويات النقدية" : "1001 الصندوق"}). ضيف الحساب وبعدها سجّل التسوية تاني.`,
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }
      const short = direction === "SUBTRACTION";
      // Money collected from a named customer settles their receivable, so the
      // entry credits the receivable, not the cash-difference account. Booking
      // the whole amount as a difference both invented a 5900 balance and left
      // the receivable untouched while the customer's card went down.
      const receivableId = created.customerId
        ? await resolveAccountId(tx as never, body.companyId, "CUSTOMER_RECEIVABLE")
        : null;
      const counterAccountId = receivableId ?? differenceAccount.id;
      await postJournalEntry(tx, {
        companyId: body.companyId,
        date: body.settlementDate ? new Date(String(body.settlementDate)) : new Date(),
        description: `تسوية نقدية ${settlementNumber} — ${String(body.reason)}`,
        referenceType: "SETTLEMENT",
        referenceId: created.id,
        lines: short
          ? [
              { accountId: counterAccountId, debit: amount },
              { accountId: cashAccount.id, credit: amount },
            ]
          : [
              { accountId: cashAccount.id, debit: amount },
              { accountId: counterAccountId, credit: amount },
            ],
      });

      // A settlement created here is verified on the spot, so the customer side
      // has to move with it — the same way it does when an «أولي» settlement is
      // verified later. Without this, verifying moved the money and un-verifying
      // moved the customer, so cancelling pushed their debt up by the full
      // amount for money that had never been taken off it.
      if (created.customerId) {
        const effect = direction === "SUBTRACTION" ? amount : -amount;
        await tx.customer.update({
          where: { id: created.customerId },
          data: { remainingDebt: { increment: effect } },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: created.customerId, companyId: body.companyId } },
          update: { balance: { increment: effect } },
          create: { customerId: created.customerId, companyId: body.companyId, balance: effect },
        });
      }

      const after = await tx.settlement.update({
        where: { id: created.id },
        data: { treasuryId },
        include: { company: true, customer: true, engineer: true, collector: true },
      });

      await recordAudit(tx, { entity: "Settlement", entityId: created.id, action: "CREATE", after });

      return after;
    }, { timeout: 30_000, maxWait: 15_000 });

    // Business event: finance must review every new field collection.
    void notifySettlementPendingVerification({
      settlementId: settlement.id,
      settlementNumber: settlement.settlementNumber,
      amount: settlement.amount,
      collectorName: settlement.collector?.name ?? collectorExists.name,
      actorId: actor.id,
    }).catch(() => undefined);

    return NextResponse.json(settlement, { status: 201 });
  } catch (error) {
    // Two identical submits can both pass the check above and race to insert. The
    // unique index lets one through; the loser answers with the settlement that won.
    if (idempotentKey && (error as { code?: string })?.code === "P2002") {
      const already = await prisma.settlement.findFirst({ where: idempotentKey });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true }, { status: 200 });
      }
    }
    // An AccountingError already says what is missing and what to do about it;
    // replacing it with "could not add" leaves the user with a dead button.
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[settlements:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
