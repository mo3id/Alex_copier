import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("returns");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const companyId = searchParams.get("companyId");
    const supplierId = searchParams.get("supplierId");

    if (!companyId) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }
    // Same rule on the purchase side: only the company's own orders.

    if (!canActOnCompany(user as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }

    const purchaseOrders = await prisma.purchaseOrder.findMany({
      where: {
        companyId,
        ...(supplierId ? { supplierId } : {}),
        status: { not: "CANCELLED" },
      },
      include: {
        supplier: { select: { id: true, name: true } },
        items: {
          include: {
            // The line knows which store it shipped from.
            warehouse: { select: { name: true } },
            product: {
              select: {
                id: true,
                name: true,
                sku: true,
                inventoryItems: { select: { quantity: true } },
              },
            },
            returns: {
              where: { status: { notIn: ["REJECTED", "REVERSED"] } },
              select: { quantity: true },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // A line written before the line-level store existed has no warehouse of
    // its own; its stock came into the company's main store, so name that.
    const mainWarehouse =
      typeof prisma.warehouse?.findFirst === "function"
        ? await prisma.warehouse.findFirst({ where: { companyId, isMain: true }, select: { name: true } })
        : null;

    const data = purchaseOrders.map((order) => ({
      id: order.id,
      orderNumber: order.orderNumber,
      invoiceNumber: order.invoiceNumber,
      orderDate: order.orderDate,
      createdAt: order.createdAt,
      status: order.status,
      total: order.total,
      supplier: order.supplier,
      items: order.items.map((item) => {
        const returnedQuantity = item.returns.reduce((sum, r) => sum + r.quantity, 0);
        return {
          id: item.id,
          productId: item.productId,
          productName: item.product.name,
          // Which store this line shipped from: the return goes back there.
          warehouseId: (item as { warehouseId?: string | null }).warehouseId ?? null,
          warehouseName:
            (item as { warehouse?: { name: string } | null }).warehouse?.name ?? mainWarehouse?.name ?? null,
          sku: item.product.sku,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          returnedQuantity,
          availableQuantity: Math.max(0, item.quantity - returnedQuantity),
          stock: item.product.inventoryItems.reduce((sum, inv) => sum + inv.quantity, 0),
        };
      }),
    }));

    return NextResponse.json(data);
  } catch (error) {
    console.error("Failed to fetch purchase orders:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
