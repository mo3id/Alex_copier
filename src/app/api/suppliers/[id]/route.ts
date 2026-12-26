import { withApiErrors, authFailure, unknownFieldBody, unknownFieldName, deleteFailureResponse } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { archivedBecauseUsedMessage, supplierUsage } from "@/lib/record-usage";
import { requireAuth, requireAction, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport } from "@/lib/company-scope";
import { traceError } from "@/lib/prisma-errors";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";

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
    const supplier = await prisma.supplier.findUnique({
      where: { id },
      include: {
        company: true,
        purchaseOrders: {
          orderBy: { orderDate: "desc" },
          include: {
            items: {
              include: { product: { select: { id: true, name: true, sku: true } } },
            },
          },
        },
        returns: {
          orderBy: { createdAt: "desc" },
          include: {
            product: { select: { id: true, name: true, sku: true } },
          },
        },
        payments: {
          orderBy: { paymentDate: "desc" },
          include: { company: { select: { id: true, name: true } } },
        },
        treasuryTransactions: {
          where: { partyType: "SUPPLIER", status: "POSTED" },
          select: {
            id: true,
            companyId: true,
            voucherType: true,
            voucherNumber: true,
            amount: true,
            transactionDate: true,
            description: true,
            reversedTransactionId: true,
            createdAt: true,
            company: { select: { id: true, name: true } },
          },
          orderBy: { transactionDate: "desc" },
        },
      },
    });

    if (!supplier) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // A supplier belongs to one company. The list was scoped but this detail was
    // not, so a company manager holding another company's supplier id could read
    // its purchases, payments and vouchers.
    if (!canViewCompanyReport(user, supplier.companyId)) {
      return NextResponse.json({ error: "هذا المورد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const reversedIds = new Set(
      (supplier.treasuryTransactions ?? [])
        .map((t) => t.reversedTransactionId)
        .filter((tid): tid is string => Boolean(tid)),
    );
    const treasuryReceipts = (supplier.treasuryTransactions ?? [])
      .filter((t) => t.voucherType === "RECEIPT" && !t.reversedTransactionId && !reversedIds.has(t.id))
      .map((t) => ({
        id: `treasury-${t.id}`,
        supplierId: supplier.id,
        companyId: t.companyId,
        purchaseOrderId: null,
        amount: -t.amount,
        paymentDate: t.transactionDate,
        paymentMethod: "RECEIPT",
        docNumber: t.voucherNumber,
        notes: `استلام نقدية من المورد: ${t.description}`,
        createdAt: t.createdAt,
        company: t.company,
      }));
    const mergedPayments = [...supplier.payments, ...treasuryReceipts].sort(
      (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime(),
    );

    const totalPurchases = supplier.purchaseOrders
      .filter((o) => o.status !== "DRAFT" && o.status !== "CANCELLED")
      .reduce((sum, o) => sum + (o.total || 0), 0);
    const totalPayments = mergedPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const returnsTotal = supplier.returns
      .filter((r) => r.status === "APPROVED" || r.status === "COMPLETED")
      .reduce((sum, r) => sum + (r.total || 0), 0);
    const balance = totalPurchases - totalPayments;
    const lastPayment = mergedPayments.find((p) => p.amount > 0) || null;

    return NextResponse.json({
      ...supplier,
      payments: mergedPayments,
      totalPurchases,
      totalPayments,
      returnsTotal,
      balance,
      ordersCount: supplier.purchaseOrders.length,
      paymentsCount: mergedPayments.length,
      lastPaymentDate: lastPayment ? lastPayment.paymentDate : null,
      lastPaymentAmount: lastPayment ? lastPayment.amount : 0,
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("suppliers", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const body = await request.json();
    // One phone rule for the whole app: an Egyptian mobile, stored locally.
    const phoneCheck = checkEgyptPhone(body.phone);
    if (!phoneCheck.ok) {
      return NextResponse.json(
        { error: phoneCheck.error, code: "INVALID_PHONE", fieldErrors: { phone: phoneCheck.error } },
        { status: 400 },
      );
    }
    if (typeof body.email === "string" && body.email.trim() && !isValidEmail(body.email)) {
      return NextResponse.json(
        { error: "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.", code: "INVALID_EMAIL", fieldErrors: { email: "بريد إلكتروني غير صالح" } },
        { status: 400 },
      );
    }

    const before = await prisma.supplier.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!before) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذا المورد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    // The edit used to hand the whole request body to Prisma, so any column of
    // the supplier row could be written from the client — including companyId,
    // which moved a supplier into another company without passing the scope
    // check the create path makes. The writable fields are named here, and a
    // field the screen does not own is refused by name instead of written.
    const unknownField = rejectUnknownFields(body, [
      "name",
      "contactName",
      "phone",
      "email",
      "address",
      "taxNumber",
      "companyId",
      // Restoring an archived supplier is this same edit with isActive true. The
      // field was read below but never allowed here, so «استرجاع» answered
      // «الحقل «isActive» غير معروف» and the supplier could not come back.
      "isActive",
    ]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }

    const data: {
      name?: string;
      contactName?: string | null;
      phone?: string | null;
      email?: string | null;
      address?: string | null;
      taxNumber?: string | null;
      companyId?: string;
      isActive?: boolean;
    } = {};
    // A supplier archived because he still carried invoices comes back with the
    // same edit: isActive true. He used to leave the list for good.
    if (body.isActive !== undefined) data.isActive = body.isActive === true;
    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ error: "اسم المورد مطلوب", code: "NAME_REQUIRED", field: "name" }, { status: 400 });
    }

    const tooLong = nameTooLong(name, "اسم المورد");
    if (tooLong) return NextResponse.json(tooLong, { status: 400 });

      data.name = name;
    }
    // The validated value, not the raw one: the field is stored the local way.
    if (typeof body.phone === "string") body.phone = phoneCheck.value || null;
    for (const key of ["contactName", "phone", "email", "address", "taxNumber"] as const) {
      if (body[key] !== undefined) {
        data[key] = typeof body[key] === "string" && body[key].trim() !== "" ? body[key].trim() : null;
      }
    }
    // A company change is allowed only to a company the actor already works in,
    // and only to one that exists — the same rule the create path applies.
    if (body.companyId !== undefined && String(body.companyId) !== before.companyId) {
      const targetCompanyId = typeof body.companyId === "string" ? body.companyId.trim() : "";
      if (!targetCompanyId) {
        return NextResponse.json({ error: "الشركة مطلوبة", code: "VALIDATION_FAILED", field: "companyId" }, { status: 400 });
      }
      if (!canViewCompanyReport(actor, targetCompanyId)) {
        return NextResponse.json({ error: "مش ممكن تحوّل المورد لشركة مش تابعة لك", code: "CROSS_COMPANY" }, { status: 403 });
      }
      const target = await prisma.company.findUnique({ where: { id: targetCompanyId }, select: { id: true } });
      if (!target) {
        return NextResponse.json({ error: "الشركة غير موجودة — اختر شركة من القائمة.", code: "COMPANY_NOT_FOUND", field: "companyId" }, { status: 400 });
      }
      data.companyId = targetCompanyId;
    }

    const supplier = await prisma.supplier.update({
      where: { id },
      data,
      include: { company: true },
    });

    return NextResponse.json(supplier);
  } catch (error) {
    // A field the table does not have is a client mistake with a name; say the
    // name instead of the generic "nothing was saved".
    const unknownField = unknownFieldName(error);
    if (unknownField) {
      return NextResponse.json(unknownFieldBody(unknownField), { status: 400 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[suppliers:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("suppliers", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;

    const existing = await prisma.supplier.findUnique({
      where: { id },
      select: { id: true, name: true, companyId: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // Deleting crosses companies too: a company manager could delete another
    // company's supplier by id, along with its purchase history.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المورد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    // A supplier with recorded payments is refused, not archived. The payment
    // owns its voucher: removing the supplier first left the voucher pointing at
    // a payment nobody could open, with the cash still out of the treasury and
    // no screen that could put it back.
    const payments = await prisma.supplierPayment.findMany({
      where: { supplierId: id },
      select: { amount: true },
    });
    if (payments.length > 0) {
      const total = Math.round(payments.reduce((sum, payment) => sum + Number(payment.amount ?? 0), 0) * 100) / 100;
      return NextResponse.json(
        {
          error: `المورد «${existing.name}» عليه ${payments.length} دفعة بإجمالي ${total.toFixed(2)} ج.م. احذف الدفعات الأول من كشف حسابه — حذف المورد قبلها بيسيب سنداتها وقيمها معلّقة في الخزينة.`,
          code: "SUPPLIER_HAS_PAYMENTS",
          payments: payments.length,
          total,
        },
        { status: 409 },
      );
    }

    // Only references that still carry an effect block a hard delete. A fully
    // reversed voucher pair nets to zero, so it must not keep the supplier
    // alive: that used to make a supplier undeletable forever.
    const usage = await supplierUsage(id);
    if (usage.live > 0) {
      // Already archived: archiving again changes nothing, so name what is
      // really holding it instead of answering «archived» a second time.
      const current = await prisma.supplier.findUnique({ where: { id }, select: { isActive: true } });
      if (current && current.isActive === false) {
        return NextResponse.json(
          {
            error: `المورد مؤرشف بالفعل، ومش ممكن يتمسح نهائيًا لأنه لسه مرتبط بـ${usage.details.map((d) => `${d.label} ${d.count}`).join("، ")}. اقفل الارتباطات الأول أو استرجعه لو محتاجه.`,
            code: "SUPPLIER_ARCHIVED_HAS_LINKS",
            usage: usage.details,
          },
          { status: 409 },
        );
      }
      const archived = await prisma.supplier.update({
        where: { id },
        data: { isActive: false },
      });
      return NextResponse.json(
        {
          archived: true,
          supplier: archived,
          message: archivedBecauseUsedMessage("المورد", usage),
          code: "SUPPLIER_ARCHIVED",
          usage: usage.details,
        },
        { status: 200 },
      );
    }

    await prisma.supplier.delete({ where: { id } });
    return NextResponse.json({ message: "تم حذف المورد", archived: false });
  } catch (error) {
    return deleteFailureResponse(error);
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
