import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canActOnCompany } from "@/lib/company-scope";
import { isValidEmail } from "@/lib/validators";
import { REFERENCE_TAGS, invalidateReference } from "@/lib/reference-cache";

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    if (!canActOnCompany(actor, id)) {
      return NextResponse.json({ error: "هذا الإجراء مخصص لشركتك فقط", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const body = await request.json();
    const existing = await prisma.company.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
    }

    const data: Record<string, unknown> = {};
    // Archiving retires a company from the lists without touching its books.
    if ("archived" in body) {
      data.archivedAt = body.archived ? new Date() : null;
    }
    if ("name" in body) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ error: "اسم الشركة مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
      }
      data.name = name;
    }
    for (const field of ["nameAr", "taxNumber", "tradeRegister", "address", "phone", "email", "logoUrl"] as const) {
      if (field in body) {
        const value = body[field];
        data[field] = typeof value === "string" && value.trim() !== "" ? value.trim() : null;
      }
    }
    // Same rule as create: an address that is not an address is refused, not
    // saved as typed.
    if (typeof data.email === "string" && !isValidEmail(data.email)) {
      return NextResponse.json(
        { error: "صيغة البريد الإلكتروني غير صحيحة", code: "INVALID_EMAIL", field: "email" },
        { status: 400 },
      );
    }
    if ("isActive" in body) data.isActive = body.isActive === true;

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "لا توجد بيانات للتحديث", code: "NO_CHANGES" }, { status: 400 });
    }

    const company = await prisma.company.update({ where: { id }, data });
    invalidateReference(REFERENCE_TAGS.companies);
    return NextResponse.json(company);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002") {
      return NextResponse.json(
        { error: "اسم الشركة مستخدم بالفعل", code: "DUPLICATE_COMPANY_NAME" },
        { status: 409 },
      );
    }
    console.error("[companies] PUT failed:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("companies", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    if (!canActOnCompany(actor, id)) {
      return NextResponse.json({ error: "هذا الإجراء مخصص لشركتك فقط", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const existing = await prisma.company.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 404 });
    }

    const [
      usersCount,
      productsCount,
      warehousesCount,
      machinesCount,
      customersLedgerCount,
      expensesCount,
      salesOrdersCount,
      purchaseOrdersCount,
      treasuryTxCount,
      treasuriesCount,
      contractsCount,
      returnsCount,
      settlementsCount,
      investorsCount,
    ] = await Promise.all([
      prisma.user.count({ where: { companyId: id } }),
      prisma.product.count({ where: { companyId: id } }),
      prisma.warehouse.count({ where: { companyId: id } }),
      prisma.machine.count({ where: { OR: [
        { companyId: id },
        { companyId: null, product: { companyId: id } },
      ] } }),
      prisma.customerLedger.count({ where: { companyId: id } }),
      prisma.expense.count({ where: { companyId: id } }),
      prisma.salesOrder.count({ where: { companyId: id } }),
      prisma.purchaseOrder.count({ where: { companyId: id } }),
      // A voucher that was already deleted is not a live reference. Counting
      // every row made a company undeletable because of history the sweep had
      // already removed: «18 حركات خزينة» when only 7 rows still existed.
      prisma.treasuryTransaction.count({ where: { companyId: id, isDeleted: false } }),
      prisma.treasury.count({ where: { companyId: id } }),
      prisma.contract.count({ where: { companyId: id } }),
      prisma.returnTransaction.count({ where: { companyId: id } }),
      prisma.settlement.count({ where: { companyId: id } }),
      prisma.investor.count({ where: { companyId: id } }),
    ]);

    const otherBlockersCount =
      usersCount +
      productsCount +
      warehousesCount +
      machinesCount +
      expensesCount +
      salesOrdersCount +
      purchaseOrdersCount +
      treasuryTxCount +
      treasuriesCount +
      contractsCount +
      returnsCount +
      settlementsCount +
      investorsCount;

    const blockers = {
      users: usersCount,
      products: productsCount,
      warehouses: warehousesCount,
      machines: machinesCount,
      customerLedger: customersLedgerCount,
      expenses: expensesCount,
      salesOrders: salesOrdersCount,
      purchaseOrders: purchaseOrdersCount,
      treasuryTransactions: treasuryTxCount,
      treasuries: treasuriesCount,
      contracts: contractsCount,
      returns: returnsCount,
      settlements: settlementsCount,
      investors: investorsCount,
    };

    if (otherBlockersCount > 0) {
      const labels: [number, string][] = [
        [usersCount, "مستخدمين"],
        [productsCount, "منتجات"],
        [warehousesCount, "مستودعات"],
        [machinesCount, "ماكينات"],
        [customersLedgerCount, "قيود دفتر عميل"],
        [expensesCount, "مصروفات"],
        [salesOrdersCount, "فواتير مبيعات"],
        [purchaseOrdersCount, "أوامر شراء"],
        [treasuryTxCount, "حركات خزينة"],
        [treasuriesCount, "خزائن"],
        [contractsCount, "عقود"],
        [returnsCount, "مرتجعات"],
        [settlementsCount, "تسويات"],
        [investorsCount, "مستثمرين"],
      ];
      const details = labels
        .filter(([count]) => count > 0)
        .map(([count, label]) => `${label} ${count}`)
        .join("، ");
      return NextResponse.json(
        {
          error: `لا يمكن حذف الشركة لأنها ما زالت مرتبطة بـ: ${details}. راجع السجلات المذكورة في شاشاتها. استخدم النقل أو الأرشفة أو العكس حسب نوع السجل، ثم أعد المحاولة. لا تحذف السجل المالي أو سجل الملكية لمجرد حذف الشركة.`,
          code: "COMPANY_IN_USE",
          blockers,
        },
        { status: 409 },
      );
    }

    await auditTransaction(async (tx) => {
      if (customersLedgerCount > 0) {
        await tx.customerLedger.deleteMany({ where: { companyId: id } });
      }
      await tx.userCompanyAccess.deleteMany({ where: { companyId: id } });
      await tx.company.delete({ where: { id } });
    });
    invalidateReference(REFERENCE_TAGS.companies);
    return NextResponse.json({ message: "تم حذف الشركة" });
  } catch (error) {
    console.error("[companies] DELETE failed:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
