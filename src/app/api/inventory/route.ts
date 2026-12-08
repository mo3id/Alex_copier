import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifyLowStockAfterMovement } from "@/lib/notifications";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("inventory");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }
    const url = new URL(request.url);
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const inventory = await prisma.warehouseInventory.findMany({
      where: {
        ...(includeArchived ? {} : { product: { isActive: true } }),
        warehouse: {
          ...(includeArchived ? {} : { isActive: true }),
          ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
        },
      },
      include: {
        product: true,
        warehouse: true,
      },
      orderBy: { warehouse: { name: "asc" } },
    });
    if (url.searchParams.get("catalog") === "true") {
      // A user tied to one company only gets that company's catalog. Without
      // this the product pickers listed every company's products.
      const scopeWhere = scopeCompanyId ? { companyId: scopeCompanyId } : {};
      const [warehouses, products] = await Promise.all([
        prisma.warehouse.findMany({ where: { isActive: true, ...scopeWhere }, orderBy: { name: "asc" } }),
        prisma.product.findMany({ where: { isActive: true, ...scopeWhere }, orderBy: { name: "asc" } }),
      ]);
      return NextResponse.json({ inventory, warehouses, products });
    }
    return NextResponse.json(inventory);
  } catch (error) {
    return NextResponse.json({ error: "Failed to fetch inventory" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("inventory", "add");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json({ error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 });
    }
    const body = await request.json();
    const { warehouseId, productId, quantity, movementType, referenceId, notes } = body;

    if (!warehouseId || !productId || !movementType || !Number.isInteger(quantity) || quantity <= 0) {
      return NextResponse.json({ error: "بيانات حركة المخزون غير صالحة", code: "INVALID_MOVEMENT_DATA" }, { status: 400 });
    }

    const incoming = ["PURCHASE_IN", "INTER_COMPANY_IN", "ENGINEER_RETURN", "SALE_RETURN_IN"].includes(movementType);
    const movement = await prisma.$transaction(async (tx) => {
      const existing = await tx.warehouseInventory.findUnique({
        where: { warehouseId_productId: { warehouseId, productId } },
      });
      const available = existing?.quantity ?? 0;
      if (!incoming && available < quantity) {
        throw new Error(`INSUFFICIENT_STOCK:${available}:${quantity}`);
      }

      if (existing) {
        await tx.warehouseInventory.update({
          where: { warehouseId_productId: { warehouseId, productId } },
          data: { quantity: incoming ? available + quantity : available - quantity },
        });
      } else if (incoming) {
        await tx.warehouseInventory.create({ data: { warehouseId, productId, quantity } });
      } else {
        throw new Error(`INSUFFICIENT_STOCK:0:${quantity}`);
      }

      return tx.stockMovement.create({
        data: { warehouseId, productId, quantity, movementType, referenceId, notes },
        include: { warehouse: true, product: true },
      });
    });

    // Business event: warn inventory custodians when stock runs low.
    if (!incoming) {
      try {
        const remaining = await prisma.warehouseInventory.findUnique({
          where: { warehouseId_productId: { warehouseId, productId } },
          select: { quantity: true },
        });
        if (remaining) {
          void notifyLowStockAfterMovement({
            productId,
            productName: movement.product?.name ?? "",
            warehouseName: movement.warehouse?.name ?? "",
            remaining: remaining.quantity,
            actorId: actor.id,
          }).catch(() => undefined);
        }
      } catch {
        // notification must never fail the movement
      }
    }

    return NextResponse.json(movement, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("INSUFFICIENT_STOCK")) {
      const parts = error.message.split(":");
      const avail = Number(parts[1] ?? 0);
      const reqQty = Number(parts[2] ?? 0);
      if (avail <= 0) {
        return NextResponse.json(
          {
            error: "لا يوجد رصيد لهذا المنتج في هذا المستودع. سجّل «وارد شراء» أو أضف رصيدًا أولاً.",
            code: "ZERO_STOCK",
          },
          { status: 409 },
        );
      }
      return NextResponse.json(
        {
          error: `الكمية المطلوبة (${reqQty}) أكبر من الرصيد المتاح في هذا المستودع (${avail}).`,
          code: "INSUFFICIENT_STOCK",
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "Failed to create stock movement" }, { status: 500 });
  }
}

async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("inventory", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }
    const id = new URL(request.url).searchParams.get("id")?.trim() ?? "";
    if (!id) {
      return NextResponse.json({ error: "معرف صف المخزون مطلوب", code: "ID_REQUIRED" }, { status: 400 });
    }
    const row = await prisma.warehouseInventory.findUnique({
      where: { id },
      include: { warehouse: { select: { companyId: true } } },
    });
    if (!row) {
      return NextResponse.json({ error: "صف المخزون غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, row.warehouse.companyId)) {
      return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 });
    }
    await prisma.warehouseInventory.delete({ where: { id } });
    return NextResponse.json({ ok: true, deleted: true });
  } catch (error) {
    console.error("DELETE /api/inventory failed", error);
    return NextResponse.json({ error: "تعذر حذف صف المخزون" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const DELETE = withApiErrors(DELETE__raw);
