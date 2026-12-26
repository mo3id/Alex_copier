import { withApiErrors, authFailure, deleteFailureResponse } from "@/lib/api-errors";
import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { auditTransaction } from "@/lib/audit";
import { archivedBecauseUsedMessage, customerUsage } from "@/lib/record-usage";
import { requireAuth, requirePageAccess, requireAction, type ActionKey } from "@/lib/auth-helpers";
import { ownEngineerId } from "@/lib/engineer-scope";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * PUT and DELETE share this check, so the action is passed in rather than
 * hard-coded — otherwise one of the two verbs would guard on the wrong
 * permission.
 *
 * An ENGINEER may only touch their own customers. GET already enforced that;
 * without repeating it here the page-level `customers:edit` / `customers:delete`
 * permission alone would let any engineer rewrite or remove any other
 * engineer's customer.
 */
async function guardMutations(action: ActionKey, customerId: string) {
  const actor = await requireAction("customers", action);
  if (!actor) {
    const authed = await requireAuth();
    return {
      actor: null,
      response: authFailure(authed),
    };
  }
  if ((actor as { role?: string }).role === "ENGINEER") {
      const mine = await ownEngineerId((actor as { id?: string }).id);
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { engineerId: true },
    });
    if (!mine || customer?.engineerId !== mine) {
      return {
        actor: null,
        response: NextResponse.json(
          { error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" },
          { status: 403 },
        ),
      };
    }
  }
  return { actor };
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
    // A customer is one across the group; what belongs to a company is his
    // dealings with it. A company-scoped reader opens the same customer and
    // reads his own company's rows inside it — orders, contracts, requests,
    // machines, payments and the ledger balance — instead of being told the
    // record does not exist while it sits in his own list.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const companyWhere = scopeCompanyId ? { companyId: scopeCompanyId } : {};
    const customer = await prisma.customer.findUnique({
      where: { id },
      include: {
        locations: true,
        ledgers: scopeCompanyId ? { where: { companyId: scopeCompanyId } } : true,
        orders: { where: companyWhere },
        contracts: { where: companyWhere },
        serviceRequests: { where: companyWhere },
        machines: { where: companyWhere },
        engineer: { select: { id: true, name: true } },
        payments: {
          where: companyWhere,
          orderBy: { paymentDate: "desc" },
          include: { company: { select: { id: true, name: true } } },
        },
      },
    });

    if (!customer) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // Engineers may only open their assigned customers.
    const role = (user as { role?: string }).role;
    if (role === "ENGINEER") {
      const userId = (user as { id?: string }).id ?? "";
      const mine = await prisma.engineer.findUnique({ where: { userId }, select: { id: true } });
      if (!mine || customer.engineerId !== mine.id) {
        return NextResponse.json({ error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" }, { status: 403 });
      }
    }

    const { statementToken: _t, statementTokenExpiresAt: _e, totalDebt: _d, creditLimit: _c, ...safeCustomer } = customer;
    void _t;
    void _e;
    if (!scopeCompanyId) {
      // The group reader still gets the customer's running total across every
      // company he deals with.
      return NextResponse.json({ ...safeCustomer, totalDebt: _d, creditLimit: _c });
    }
    // The scoped reader gets his own company's balance, and none of the
    // customer's totals across the group.
    const own = (customer.ledgers ?? []).find((ledger) => ledger.companyId === scopeCompanyId);
    return NextResponse.json({ ...safeCustomer, remainingDebt: own?.balance ?? 0 });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { actor, response } = await guardMutations("edit", id);
    if (!actor && response) return response;
    const body = await request.json();
    // One phone rule for the whole app: an Egyptian mobile, stored locally.
    // The field used to take anything — «abc» and «12» were saved as customers.
    const phoneCheck = checkEgyptPhone(body.phone);
    if (!phoneCheck.ok) {
      return NextResponse.json(
        { error: phoneCheck.error, code: "INVALID_PHONE", fieldErrors: { phone: phoneCheck.error } },
        { status: 400 },
      );
    }
    const whatsappCheck = checkEgyptPhone(body.whatsapp);
    if (!whatsappCheck.ok) {
      return NextResponse.json(
        { error: whatsappCheck.error, code: "INVALID_PHONE", fieldErrors: { whatsapp: whatsappCheck.error } },
        { status: 400 },
      );
    }
    if (typeof body.email === "string" && body.email.trim() && !isValidEmail(body.email)) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.", code: "INVALID_EMAIL", fieldErrors: { email: "بريد إلكتروني غير صالح" } },
        { status: 400 },
      );
    }

    // The rows the system owns — the cash-sale customer CASH-000 — keep their
    // name: invoices, statements and reports identify them by it.
    const systemRow = await prisma.customer.findUnique({ where: { id }, select: { code: true } });
    if (systemRow?.code && typeof body.name === "string" && body.name.trim() !== "") {
      const current = await prisma.customer.findUnique({ where: { id }, select: { name: true } });
      if (current && body.name.trim() !== current.name) {
        return NextResponse.json(
          { error: "كارت النظام محمي — الاسم ما يتغيرش", code: "SYSTEM_CUSTOMER_PROTECTED" },
          { status: 409 },
        );
      }
    }

    if ("name" in body && (typeof body.name !== "string" || body.name.trim() === "")) {
      return NextResponse.json({ error: "اسم العميل مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    const {
      name, phone, email, address, customerType, taxNumber, creditLimit,
      companyName, contactPerson, whatsapp, city, governorate, gpsLat, gpsLng, tradeRegister, paymentTerms,
      totalDebt, remainingDebt, notes, engineerId, companyIds,
    } = body;

    const tooLong = nameTooLong(name, "اسم العميل");
    if (tooLong) return NextResponse.json(tooLong, { status: 400 });

    const updateData: Record<string, unknown> = {};
    // Bringing an archived customer back is the same edit with isActive: true —
    // without it a customer that was archived had no way back from the screen.
    if ("isActive" in body) updateData.isActive = body.isActive === true;
    if (name !== undefined) updateData.name = name.trim();
    if (phone !== undefined) updateData.phone = phoneCheck.value || null;
    if (email !== undefined) updateData.email = email;
    if (address !== undefined) updateData.address = address;
    if (customerType !== undefined) updateData.customerType = customerType;
    if (taxNumber !== undefined) updateData.taxNumber = taxNumber;
    if (creditLimit !== undefined) updateData.creditLimit = Number(creditLimit);
    if (companyName !== undefined) updateData.companyName = companyName;
    if (contactPerson !== undefined) updateData.contactPerson = contactPerson;
    if (whatsapp !== undefined) updateData.whatsapp = whatsappCheck.value || null;
    if (city !== undefined) updateData.city = city;
    if (governorate !== undefined) updateData.governorate = governorate;
    if (gpsLat !== undefined) updateData.gpsLat = gpsLat != null ? Number(gpsLat) : null;
    if (gpsLng !== undefined) updateData.gpsLng = gpsLng != null ? Number(gpsLng) : null;
    if (tradeRegister !== undefined) updateData.tradeRegister = tradeRegister;
    if (paymentTerms !== undefined) updateData.paymentTerms = paymentTerms;
    if (totalDebt !== undefined) updateData.totalDebt = Math.max(0, Number(totalDebt));
    if (remainingDebt !== undefined) updateData.remainingDebt = Math.max(0, Number(remainingDebt));
    if (notes !== undefined) updateData.notes = notes != null && String(notes).trim() !== "" ? String(notes).trim() : null;
    // Reassigning is a management decision: an engineer editing their own
    // customer could otherwise hand it (or take it) from another engineer.
    if (engineerId !== undefined && (actor as { role?: string }).role !== "ENGINEER") {
      if (engineerId == null || String(engineerId).trim() === "") {
        updateData.engineerId = null;
      } else {
        const engineer = await prisma.engineer.findUnique({ where: { id: String(engineerId) }, select: { id: true } });
        if (!engineer) {
          return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
        }
        updateData.engineerId = engineer.id;
      }
    }

    // ---- company membership reconciliation (move / add / remove) ----
    // `companyIds` = full list of companies the customer should belong to.
    // A customer may belong to several companies; duplication inside one
    // company is impossible (CustomerLedger @@unique(customerId, companyId)).
    // Financial safety: removing a membership is blocked when that company's
    // ledger balance for this customer is not zero, so no money is lost.
    let desiredCompanyIds: string[] | undefined;
    if (companyIds !== undefined) {
      if (!Array.isArray(companyIds)) {
        return NextResponse.json({ error: "الشركات غير صالحة", code: "INVALID_COMPANIES" }, { status: 400 });
      }
      const ids = [...new Set(companyIds.map((c) => String(c)).filter(Boolean))];
      const found = await prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true } });
      if (found.length !== ids.length) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
      const currentLedgers = await prisma.customerLedger.findMany({ where: { customerId: id }, select: { companyId: true, balance: true } });
      const toRemove = currentLedgers.filter((l) => !ids.includes(l.companyId));
      const blocked = toRemove.filter((l) => Math.round((l.balance ?? 0) * 100) / 100 !== 0).map((l) => l.companyId);
      if (blocked.length) {
        return NextResponse.json(
          { error: "لا يمكن إزالة العميل من شركة له فيها رصيد غير صفري", code: "COMPANY_BALANCE_NOT_ZERO", companies: blocked },
          { status: 400 },
        );
      }
      desiredCompanyIds = ids;
    }

    // No membership change requested: keep the original simple update path.
    if (desiredCompanyIds === undefined) {
      const customer = await prisma.customer.update({
        where: { id },
        data: updateData,
        include: { locations: true, ledgers: true },
      });
      const { statementToken: _t, statementTokenExpiresAt: _e, ...safeCustomer } = customer;
      void _t;
      void _e;
      return NextResponse.json(safeCustomer);
    }

    // Membership change requested: update fields + reconcile links atomically.
    const result = await auditTransaction(async (tx) => {
      await tx.customer.update({ where: { id }, data: updateData });

      const current = await tx.customerLedger.findMany({ where: { customerId: id }, select: { companyId: true } });
      const currentIds = new Set(current.map((l) => l.companyId));
      const desired = new Set(desiredCompanyIds);
      // add memberships (zero balance; never creates duplicate inside a company)
      for (const cid of desired) {
        if (!currentIds.has(cid)) {
          await tx.customerLedger.create({ data: { customerId: id, companyId: cid, balance: 0 } });
        }
      }
      // remove memberships only when safe (zero balance, validated above)
      for (const cid of currentIds) {
        if (!desired.has(cid)) {
          await tx.customerLedger.deleteMany({ where: { customerId: id, companyId: cid, balance: 0 } });
        }
      }

      return tx.customer.findUnique({ where: { id }, include: { locations: true, ledgers: true } });
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    console.error("[customers] PUT failed:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { actor, response } = await guardMutations("delete", id);
    if (!actor && response) return response;

    const systemCustomer = await prisma.customer.findUnique({ where: { id }, select: { code: true } });
    if (systemCustomer?.code) {
      return NextResponse.json(
        { error: "كارت النظام محمي — ما يتشالش", code: "SYSTEM_CUSTOMER_PROTECTED" },
        { status: 409 },
      );
    }

    const [machinesCount, requestsCount, contractsCount, salesOrdersCount, settlementsCount, allVouchers] = await Promise.all([
      prisma.machine.count({ where: { currentOwnerId: id } }),
      prisma.serviceRequest.count({ where: { customerId: id } }),
      prisma.contract.count({ where: { customerId: id } }),
      prisma.salesOrder.count({ where: { customerId: id } }),
      prisma.settlement.count({ where: { customerId: id } }),
      prisma.treasuryTransaction.findMany({
        where: { customerId: id, isDeleted: false },
        select: { id: true, status: true, reversedTransactionId: true, amount: true },
      }),
    ]);
    const reversedIds = new Set(
      allVouchers
        .map((v) => v.reversedTransactionId)
        .filter((txId): txId is string => Boolean(txId)),
    );
    const liveVouchers = allVouchers.filter(
      (v) => v.status === "POSTED" && !v.reversedTransactionId && !reversedIds.has(v.id),
    );
    const treasuryCount = liveVouchers.length;
    // ?check=1: report what ties the customer down without deleting (feeds the
    // delete dialog so it can show links and balance before confirming).
    if (new URL(request.url).searchParams.get("check") === "1") {
      const c = await prisma.customer.findUnique({ where: { id }, select: { remainingDebt: true, totalDebt: true } });
      return NextResponse.json({
        machines: machinesCount,
        serviceRequests: requestsCount,
        contracts: contractsCount,
        salesOrders: salesOrdersCount,
        settlements: settlementsCount,
        treasuryTransactions: treasuryCount,
        reversedTreasuryTransactions: allVouchers.length - treasuryCount,
        remainingDebt: c?.remainingDebt ?? 0,
        blocked: machinesCount + requestsCount + contractsCount + salesOrdersCount + settlementsCount + treasuryCount > 0,
      });
    }
    // A customer with recorded payments is refused, not archived: the payment
    // owns its receipt, and removing the customer first left the receipt pointing
    // at a payment nobody could open while the money stayed in the treasury.
    const [payments, payingCustomer] = await Promise.all([
      prisma.customerPayment.findMany({ where: { customerId: id }, select: { amount: true } }),
      prisma.customer.findUnique({ where: { id }, select: { name: true } }),
    ]);
    if (payments.length > 0) {
      const total = Math.round(payments.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0) * 100) / 100;
      return NextResponse.json(
        {
          error: `العميل «${payingCustomer?.name ?? ""}» عليه ${payments.length} دفعة بإجمالي ${total.toFixed(2)} ج.م. احذف الدفعات الأول من كشف حسابه — حذف العميل قبلها بيسيب سنداتها وقيمها معلّقة في الخزينة.`,
          code: "CUSTOMER_HAS_PAYMENTS",
          payments: payments.length,
          total,
        },
        { status: 409 },
      );
    }

    // A customer that still carries live records is archived, not refused: the
    // row leaves every list and its name is free again, while the history stays
    // readable. Refusing outright left people unable to remove a customer they
    // had just created by mistake.
    const usage = await customerUsage(id);
    if (usage.live > 0) {
      // Already archived: archiving again changes nothing, so say what is really
      // holding it instead of answering «archived» a second time.
      const current = await prisma.customer.findUnique({ where: { id }, select: { isActive: true } });
      if (current && current.isActive === false) {
        return NextResponse.json(
          {
            error: `العميل مؤرشف بالفعل، ومش ممكن يتمسح نهائيًا لأنه لسه مرتبط بـ${usage.details.map((d) => `${d.label} ${d.count}`).join("، ")}. اقفل الارتباطات الأول أو استرجعه لو محتاجه.`,
            code: "CUSTOMER_ARCHIVED_HAS_LINKS",
            usage: usage.details,
          },
          { status: 409 },
        );
      }
      const archived = await prisma.customer.update({
        where: { id },
        data: { isActive: false },
      });
      return NextResponse.json(
        {
          archived: true,
          customer: archived,
          message: archivedBecauseUsedMessage("العميل", usage),
          code: "CUSTOMER_ARCHIVED",
          usage: usage.details,
        },
        { status: 200 },
      );
    }

    // A customer with money on his card and nothing else holding him is a
    // write-off, so the screen must say so before it happens.
    const balanceRow = await prisma.customer.findUnique({
      where: { id },
      select: { remainingDebt: true, totalDebt: true, name: true },
    });
    const owed = Number(balanceRow?.remainingDebt ?? 0);
    if (Math.abs(owed) > 0.005) {
      const confirmed = new URL(request.url).searchParams.get("confirmBalance") === "1";
      if (!confirmed) {
        return NextResponse.json(
          {
            error: `العميل «${balanceRow?.name ?? ""}» عليه رصيد ${owed.toFixed(2)} ج.م. لو كمّلت هنحذف العميل ورصيده ده هيتشال من الكشف نهائيًا — مفيش فاتورة أو سند بيرجع.`,
            code: "CUSTOMER_HAS_BALANCE",
            needsConfirmation: true,
            remainingDebt: Math.round(owed * 100) / 100,
          },
          { status: 409 },
        );
      }
    }

    await auditTransaction(async (tx) => {
      if (allVouchers.length > 0) {
        // Preserve reversed voucher audit trail in treasury while unlinking the deleted test/unused customer.
        await tx.treasuryTransaction.updateMany({
          where: { customerId: id },
          data: { customerId: null },
        });
      }
      await tx.customerLocation.deleteMany({ where: { customerId: id } });
      await tx.customerPayment.deleteMany({ where: { customerId: id } });
      await tx.customerLedger.deleteMany({ where: { customerId: id } });
      await tx.customer.delete({ where: { id } });
    });
    return NextResponse.json({ message: "تم حذف العميل" });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return deleteFailureResponse(error);
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// Deleting reverses stock, vouchers and the ledger; the default function limit
// kills that mid-way and the screen gets no answer at all.
export const maxDuration = 60;
