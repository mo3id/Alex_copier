import { withApiErrors, authFailure, deleteFailureResponse } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { canViewCompanyReport } from "@/lib/company-scope";
import { requireAuth, requireAction } from "@/lib/auth-helpers";

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("inventory", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const body = await request.json();
    const existing = await prisma.warehouse.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المستودع غير موجود", code: "WAREHOUSE_NOT_FOUND" }, { status: 404 });
    }
    // A warehouse belongs to one company: reading, editing or deleting another
    // company's warehouse by id must be refused, not just hidden from the list.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المستودع يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const data: Record<string, unknown> = {};
    if ("name" in body) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) {
        return NextResponse.json({ error: "اسم المستودع مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
      }
      data.name = name;
    }
    if ("companyId" in body) {
      const companyId = typeof body.companyId === "string" ? body.companyId : "";
      const company = companyId ? await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }) : null;
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
      data.companyId = companyId;
    }
    if ("isMain" in body) data.isMain = body.isMain === true;

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "لا توجد بيانات للتحديث", code: "NO_CHANGES" }, { status: 400 });
    }

    // Same rule on edit: one main warehouse per company, so promoting this one
    // demotes the company's previous main instead of standing beside it.
    const targetCompanyId = (data.companyId as string | undefined) ?? existing.companyId;
    const warehouse = await auditTransaction(async (tx) => {
      if (data.isMain === true) {
        await tx.warehouse.updateMany({
          where: { companyId: targetCompanyId, isMain: true, id: { not: id } },
          data: { isMain: false },
        });
      }
      return tx.warehouse.update({ where: { id }, data, include: { company: true } });
    });
    return NextResponse.json(warehouse);
  } catch (error) {
    console.error("[warehouses] PUT failed:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("inventory", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const existing = await prisma.warehouse.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المستودع غير موجود", code: "WAREHOUSE_NOT_FOUND" }, { status: 404 });
    }
    // A warehouse belongs to one company: reading, editing or deleting another
    // company's warehouse by id must be refused, not just hidden from the list.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المستودع يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const [inventoryCount, movementCount] = await Promise.all([
      prisma.warehouseInventory.count({ where: { warehouseId: id } }),
      prisma.stockMovement.count({ where: { warehouseId: id } }),
    ]);
    if (inventoryCount > 0 || movementCount > 0) {
      const error =
        inventoryCount > 0 && movementCount > 0
          ? `لا يمكن حذف مستودع به مخزون (${inventoryCount} صنف) وحركات سابقة (${movementCount} حركة)`
          : inventoryCount > 0
            ? `لا يمكن حذف مستودع به مخزون (${inventoryCount} صنف)`
            : `لا يمكن حذف مستودع به حركات مخزون سابقة (${movementCount} حركة)`;
      return NextResponse.json(
        { error, code: "WAREHOUSE_IN_USE", inventoryCount, movementCount },
        { status: 409 },
      );
    }

    await prisma.warehouse.delete({ where: { id } });
    return NextResponse.json({ message: "تم حذف المستودع" });
  } catch (error) {
    return deleteFailureResponse(error);
  }
}

async function PATCH__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("inventory", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const existing = await prisma.warehouse.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "المستودع غير موجود", code: "WAREHOUSE_NOT_FOUND" }, { status: 404 });
    }
    // A warehouse belongs to one company: reading, editing or deleting another
    // company's warehouse by id must be refused, not just hidden from the list.
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذا المستودع يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const nextIsActive =
      typeof body?.isActive === "boolean" ? body.isActive : !existing.isActive;

    const updated = await prisma.warehouse.update({
      where: { id },
      data: { isActive: nextIsActive },
      include: { company: true, _count: { select: { inventory: true } } },
    });
    return NextResponse.json(updated);
  } catch (error) {
    console.error("[warehouses] PATCH failed:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "PATCH_FAILED" }, { status: 500 });
  }
}

export const PUT = withApiErrors(PUT__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
