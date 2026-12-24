import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAnyPage } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAnyPage("warehouses", "inventory");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const warehouse = await prisma.warehouse.findUnique({ where: { id }, select: { id: true, name: true, companyId: true } });
    if (!warehouse) return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    // A warehouse's stock and its last 200 movements are its company's figures.
    const foreignWarehouse = crossCompanyResponse(user as CompanyScopedActor, warehouse.companyId);
    if (foreignWarehouse) return foreignWarehouse;

    const [inventory, movements, totalMovements] = await Promise.all([
      prisma.warehouseInventory.findMany({
        where: { warehouseId: id },
        include: { product: { select: { id: true, name: true, sku: true, productType: true } } },
        orderBy: { product: { name: "asc" } },
      }),
      prisma.stockMovement.findMany({
        where: { warehouseId: id },
        include: { product: { select: { id: true, name: true, sku: true } } },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
      prisma.stockMovement.count({ where: { warehouseId: id } }),
    ]);

    return NextResponse.json({ warehouse, inventory, movements, totalMovements });
  } catch (e) {
    console.error("Failed to fetch warehouse inventory:", e);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
