import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { claimAudit, recordAudit, auditTransaction } from "@/lib/audit";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";
import { Prisma } from "@/generated/prisma/client";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifyLowStockAfterMovement } from "@/lib/notifications";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("inventory");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const url = new URL(request.url);
    const params = url.searchParams;
    const includeArchived = params.get("includeArchived") === "true";
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);

    const companyParam = (params.get("company") ?? "").trim();
    const warehouseParam = (params.get("warehouse") ?? "").trim();
    const productParam = (params.get("product") ?? "").trim();
    const searchParam = (params.get("q") ?? "").trim();
    const stockParam = ["low", "out", "negative", "ok"].includes(params.get("stock") ?? "")
      ? (params.get("stock") as string)
      : "";
    const wantsCatalog = params.get("catalog") === "true";

    // The scope every card and every row shares: what this user may see at all.
    const scopeWhere: Prisma.WarehouseInventoryWhereInput = {
      ...(includeArchived ? {} : { product: { isActive: true } }),
      warehouse: {
        ...(includeArchived ? {} : { isActive: true }),
        ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
      },
    };

    const where: Prisma.WarehouseInventoryWhereInput = {
      ...scopeWhere,
      // The scope wins: a user tied to one company cannot widen it with a param.
      ...(companyParam && !scopeCompanyId ? { warehouse: { ...(scopeWhere.warehouse as object), companyId: companyParam } } : {}),
      ...(warehouseParam ? { warehouseId: warehouseParam } : {}),
      ...(productParam ? { productId: productParam } : {}),
      ...(searchParam
        ? {
            OR: [
              { product: { name: { contains: searchParam, mode: "insensitive" } } },
              { product: { sku: { contains: searchParam, mode: "insensitive" } } },
              { warehouse: { name: { contains: searchParam, mode: "insensitive" } } },
            ],
          }
        : {}),
    };

    // A stock level compares a row's quantity with its product's minimum, which
    // Prisma cannot express across a relation. One query mirrors stockLevel()
    // exactly (negative < 0, out = 0, low 0 < q <= minStock, default 5) and the
    // list is narrowed to those ids, so the rows and the count agree.
    const stockIds = stockParam
      ? (
          await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT wi."id"
            FROM public."WarehouseInventory" wi
            JOIN public."Product" p ON p."id" = wi."productId"
            JOIN public."Warehouse" w ON w."id" = wi."warehouseId"
            WHERE ${includeArchived ? Prisma.sql`TRUE` : Prisma.sql`p."isActive" = TRUE AND w."isActive" = TRUE`}
              ${scopeCompanyId ? Prisma.sql`AND w."companyId" = ${scopeCompanyId}` : Prisma.empty}
              ${companyParam && !scopeCompanyId ? Prisma.sql`AND w."companyId" = ${companyParam}` : Prisma.empty}
              ${warehouseParam ? Prisma.sql`AND wi."warehouseId" = ${warehouseParam}` : Prisma.empty}
              ${productParam ? Prisma.sql`AND wi."productId" = ${productParam}` : Prisma.empty}
              ${searchParam
                ? Prisma.sql`AND (p."name" ILIKE ${"%" + searchParam + "%"} OR p."sku" ILIKE ${"%" + searchParam + "%"} OR w."name" ILIKE ${"%" + searchParam + "%"})`
                : Prisma.empty}
              AND ${
                stockParam === "negative"
                  ? Prisma.sql`wi."quantity" < 0`
                  : stockParam === "out"
                    ? Prisma.sql`wi."quantity" = 0`
                    : stockParam === "low"
                      ? Prisma.sql`wi."quantity" > 0 AND wi."quantity" <= COALESCE(p."minStock", 5)`
                      : Prisma.sql`wi."quantity" > 0 AND wi."quantity" > COALESCE(p."minStock", 5)`
              }
          `)
        ).map((row) => row.id)
      : null;

    const listWhere: Prisma.WarehouseInventoryWhereInput = stockIds
      ? { ...where, id: { in: stockIds } }
      : where;

    // The row's product and warehouse come back with only the columns the table
    // and its export render: the full product row was most of the payload.
    const itemSelect = {
      id: true,
      warehouseId: true,
      productId: true,
      quantity: true,
      product: { select: { id: true, name: true, sku: true, minStock: true, purchasePrice: true, isActive: true } },
      warehouse: { select: { id: true, name: true, companyId: true } },
    } as const;

    const paged = params.has("page") || params.has("pageSize") || Boolean(companyParam || warehouseParam || productParam || searchParam || stockParam);
    // A screen that only needs "how many of this product, in which company"
    // asks for the stock figures alone. The sales screen used to receive the
    // whole inventory row with a product object inside it: 358 KB for 544 rows,
    // for three fields it actually read.
    const wantsCompactStock = params.get("compactStock") === "1";
    if (!paged && wantsCatalog) {
      // The older catalog shape other screens still ask for: the whole list plus
      // the pickers' lists. Kept byte-compatible so those callers do not change.
      const catalogScopeOnly = scopeCompanyId ? { companyId: scopeCompanyId } : {};
      const [inventory, warehouses, products] = await Promise.all([
        prisma.warehouseInventory.findMany({
          where: listWhere,
          select: wantsCompactStock
            ? { productId: true, quantity: true, warehouse: { select: { companyId: true } } }
            : itemSelect,
          orderBy: [{ warehouse: { name: "asc" } }, { product: { name: "asc" } }],
        }),
        prisma.warehouse.findMany({ where: { isActive: true, ...catalogScopeOnly }, select: { id: true, name: true, companyId: true }, orderBy: { name: "asc" } }),
        prisma.product.findMany({
          where: { isActive: true, ...catalogScopeOnly },
          // The sales screen prices a line from the product's own tier table and
          // derives the order type from its kind, so the catalog has to carry
          // both. Without them every line opened at zero and every invoice
          // defaulted to "machine sale".
          select: {
            id: true,
            name: true,
            sku: true,
            companyId: true,
            minStock: true,
            purchasePrice: true,
            retailPrice: true,
            wholesalePrice: true,
            pricingTiers: true,
            productType: true,
            isActive: true,
          },
          orderBy: { name: "asc" },
        }),
      ]);
      return NextResponse.json({ inventory, warehouses, products });
    }

    if (!paged && !wantsCatalog) {
      // Callers that ask for nothing in particular still get the plain list.
      const inventory = await prisma.warehouseInventory.findMany({
        where: listWhere,
        select: itemSelect,
        orderBy: [{ warehouse: { name: "asc" } }, { product: { name: "asc" } }],
      });
      return NextResponse.json(inventory);
    }

    const requestedPage = Number(params.get("page"));
    const requestedSize = Number(params.get("pageSize"));
    const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;
    const pageSize = Number.isFinite(requestedSize) && requestedSize > 0 ? Math.min(Math.floor(requestedSize), 500) : 25;

    const catalogScope = scopeCompanyId ? { companyId: scopeCompanyId } : {};
    const [total, qtyAgg, outOfStock, negative, grandTotal, grandQty, grandOut, items, warehouses, products] = await Promise.all([
      prisma.warehouseInventory.count({ where: listWhere }),
      prisma.warehouseInventory.aggregate({ where: listWhere, _sum: { quantity: true } }),
      prisma.warehouseInventory.count({ where: { ...listWhere, quantity: 0 } }),
      // Counted over the whole visible stock, not the filtered slice: turning a
      // filter on must not hide the other deficits.
      prisma.warehouseInventory.count({ where: { ...scopeWhere, quantity: { lt: 0 } } }),
      // The cards above the table are the whole stock, not the filtered slice:
      // «نفد المخزون» has to keep counting every shortage while a filter is on.
      prisma.warehouseInventory.count({ where: scopeWhere }),
      prisma.warehouseInventory.aggregate({ where: scopeWhere, _sum: { quantity: true } }),
      prisma.warehouseInventory.count({ where: { ...scopeWhere, quantity: 0 } }),
      prisma.warehouseInventory.findMany({
        where: listWhere,
        select: itemSelect,
        orderBy: [{ warehouse: { name: "asc" } }, { product: { name: "asc" } }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.warehouse.findMany({ where: { isActive: true, ...catalogScope }, select: { id: true, name: true, companyId: true }, orderBy: { name: "asc" } }),
      wantsCatalog
        ? prisma.product.findMany({
            where: { isActive: true, ...catalogScope },
            select: { id: true, name: true, sku: true, companyId: true, minStock: true, purchasePrice: true, isActive: true },
            orderBy: { name: "asc" },
          })
        : Promise.resolve([]),
    ]);

    return NextResponse.json({
      items,
      total,
      page,
      pageSize,
      stats: {
        // Whole-stock figures for the cards.
        items: grandTotal,
        totalQty: Number(grandQty._sum.quantity ?? 0),
        outOfStock: grandOut,
        negative,
        warehouses: warehouses.length,
        // What the filter left, for the «معروض X من Y» line.
        shown: total,
        shownQty: Number(qtyAgg._sum.quantity ?? 0),
      },
      warehouses,
      products,
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

/** The movement types the stock enum holds; anything else is refused by name. */
const STOCK_MOVEMENT_TYPES = [
  "OPENING_IN",
  "PURCHASE_IN",
  "INTER_COMPANY_IN",
  "INTER_COMPANY_OUT",
  "SALE_OUT",
  "SALE_RETURN_IN",
  "PURCHASE_RETURN_OUT",
  "ENGINEER_CUSTODY_OUT",
  "ENGINEER_RETURN",
  "CONSUMED",
  "SCRAP",
  "ADJUSTMENT",
  "ADJUSTMENT_IN",
] as const;

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("inventory", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    const { warehouseId, productId, quantity, movementType, referenceId, notes } = body;

    if (!warehouseId || !productId || !movementType || !Number.isInteger(quantity) || quantity <= 0) {
      return NextResponse.json({ error: "بيانات حركة المخزون غير صالحة", code: "INVALID_MOVEMENT_DATA" }, { status: 400 });
    }
    // A movement type the enum does not hold used to reach Prisma and come back
    // as a 500 with a database error the storekeeper could not read (measured:
    // "ADJUSTMENT_OUT" — the decrease is plain ADJUSTMENT). It is refused by
    // name here, with the list, the same way purchase status is.
    if (!(STOCK_MOVEMENT_TYPES as readonly string[]).includes(String(movementType))) {
      return NextResponse.json(
        {
          error: "نوع حركة المخزون غير معروف — استخدم نوعًا من القائمة.",
          code: "INVALID_MOVEMENT_TYPE",
          fieldErrors: { movementType: `مطلوب: ${STOCK_MOVEMENT_TYPES.join(" / ")}` },
        },
        { status: 400 },
      );
    }

    const incoming = ["OPENING_IN", "PURCHASE_IN", "INTER_COMPANY_IN", "ENGINEER_RETURN", "SALE_RETURN_IN", "ADJUSTMENT_IN"].includes(movementType);
    // A stock correction is the one movement nobody can explain from a document,
    // so it carries its reason and its entry: increase Dr 1200 / Cr 5901,
    // decrease the other way round, both at the product's purchase price.
    const isAdjustment = movementType === "ADJUSTMENT" || movementType === "ADJUSTMENT_IN";
    if (isAdjustment && !String(notes ?? "").trim()) {
      return NextResponse.json({ error: "التسوية لازم يكون معاها سبب مكتوب.", code: "ADJUSTMENT_REASON_REQUIRED" }, { status: 400 });
    }
    claimAudit("StockMovement");

    const movement = await auditTransaction(async (tx) => {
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

      const created = await tx.stockMovement.create({
        data: { warehouseId, productId, quantity, movementType, referenceId, notes },
        include: { warehouse: true, product: true },
      });

      if (isAdjustment) {
        const warehouse = await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { companyId: true } });
        const product = await tx.product.findUnique({ where: { id: productId }, select: { purchasePrice: true } });
        const companyId = warehouse?.companyId;
        const value = Math.round(Number(product?.purchasePrice ?? 0) * quantity * 100) / 100;
        if (companyId && value > 0) {
          const inventoryId = await resolveAccountId(tx, companyId, "INVENTORY");
          let adjustmentAccount = await tx.account.findFirst({ where: { companyId, code: "5901" }, select: { id: true } });
          if (!adjustmentAccount) {
            adjustmentAccount = await tx.account.create({
              data: { companyId, code: "5901", name: "أرباح/خسائر تسوية المخزون", accountType: "EXPENSE", isActive: true },
              select: { id: true },
            });
          }
          await postJournalEntry(tx, {
            companyId,
            date: new Date(),
            description: `تسوية مخزون (${incoming ? "زيادة" : "نقص"}): ${created.product?.name ?? ""} — ${notes}`,
            referenceType: "STOCK_ADJUSTMENT",
            referenceId: created.id,
            lines: incoming
              ? [
                  { accountId: inventoryId, debit: value, credit: 0 },
                  { accountId: adjustmentAccount.id, debit: 0, credit: value },
                ]
              : [
                  { accountId: adjustmentAccount.id, debit: value, credit: 0 },
                  { accountId: inventoryId, debit: 0, credit: value },
                ],
          });
        }
      }

      await recordAudit(tx, {
        entity: "StockMovement",
        entityId: created.id,
        action: "CREATE",
        after: created,
      });

      return created;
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
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("inventory", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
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
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    // A balance is a running total, not a document: the movements that produced
    // it stay in the ledger. Deleting the row alone left +N units in
    // StockMovement with no balance behind them, so the ledger and the balances
    // disagreed and any report built from movements brought the units back.
    // Corrections go through an adjustment movement.
    const movementCount = await prisma.stockMovement.count({
      where: { productId: row.productId, warehouseId: row.warehouseId },
    });
    if (movementCount > 0) {
      return NextResponse.json(
        {
          error: `لا يمكن حذف رصيد له ${movementCount} حركة مخزون مسجلة. صحّح الرصيد بحركة تسوية بدل حذف الصف.`,
          code: "HAS_MOVEMENTS",
        },
        { status: 409 },
      );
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

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
