import { prisma } from "./prisma";
import { egyptDayStart, egyptDayEnd } from "./datetime";
import { orderByOf, resolveSort, type SortSpec } from "./list-sort";

/**
 * The single query feed behind every purchases screen: external purchase orders
 * plus the intercompany invoices joined to their originating sales order.
 * Shared by `/api/purchases` and the batched bootstrap route so both stay in sync.
 */
/** The columns the purchases list can be ordered by. */
const PURCHASE_SORT_FIELDS = ["createdAt", "orderDate", "orderNumber", "total"] as const;

export type PurchasesFeedFilters = {
  q?: string | null;
  status?: string | null;
  companyId?: string | null;
  supplierId?: string | null;
  from?: string | null;
  to?: string | null;
  /** The column the list is ordered by, and its direction. */
  sort?: string | null;
  dir?: string | null;
  /** When set, only this window of orders comes back, with the filtered total. */
  page?: number | null;
  pageSize?: number | null;
};

/** The orders filter, shared by the page window and by the totals above it. */
function ordersWhere(scopeCompanyId: string | null | undefined, filters: PurchasesFeedFilters) {
  const q = (filters.q ?? "").trim();
  // The order date filter is read in Cairo days, like every other date filter.
  const from = filters.from ? egyptDayStart(filters.from) : null;
  const to = filters.to ? egyptDayEnd(filters.to) : null;
  return {
    ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
    // A supplier's record links here with ?supplier=<id>.
    ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
    ...(filters.companyId ? { companyId: filters.companyId } : {}),
    ...(filters.status ? { status: filters.status as never } : {}),
    ...(from || to
      ? { orderDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
      : {}),
    ...(q
      ? {
          OR: [
            { orderNumber: { contains: q, mode: "insensitive" as const } },
            { invoiceNumber: { contains: q, mode: "insensitive" as const } },
            { supplier: { name: { contains: q, mode: "insensitive" as const } } },
            { company: { name: { contains: q, mode: "insensitive" as const } } },
            { items: { some: { product: { name: { contains: q, mode: "insensitive" as const } } } } },
          ],
        }
      : {}),
  };
}

export async function getPurchasesFeed(
  scopeCompanyId?: string | null,
  supplierId?: string | null,
  filters: PurchasesFeedFilters = {},
) {
  const where = ordersWhere(scopeCompanyId, { ...filters, supplierId: supplierId ?? filters.supplierId });
  const paged = typeof filters.page === "number" && filters.page > 0;
  const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 5), 200);
  // The order travels with the filters and applies to the whole set before the
  // page window; only a column this list offers is accepted.
  const sort: SortSpec = resolveSort(
    { get: (name) => (name === "sort" ? filters.sort ?? null : name === "dir" ? filters.dir ?? null : null) },
    PURCHASE_SORT_FIELDS,
    { field: "createdAt", dir: "desc" },
  );
  const orderBy = orderByOf(sort, {
    createdAt: { createdAt: "desc" },
    orderDate: { orderDate: "desc" },
    orderNumber: { orderNumber: "desc" },
    total: { total: "desc" },
  });
  const [purchases, total, totals, byStatus, intercompanyRows] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: true,
        company: true,
        items: { include: { product: true } },
        invoices: true,
      },
      orderBy: [orderBy, { id: "desc" }],
      ...(paged ? { skip: (Number(filters.page) - 1) * pageSize, take: pageSize } : {}),
    }),
    prisma.purchaseOrder.count({ where }),
    prisma.purchaseOrder.aggregate({ where, _sum: { total: true, shippingCost: true } }),
    prisma.purchaseOrder.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.interCompanyInvoice.findMany({
      where: scopeCompanyId
        ? { OR: [{ fromCompanyId: scopeCompanyId }, { toCompanyId: scopeCompanyId }] }
        : undefined,
      include: {
        fromCompany: { select: { id: true, name: true } },
        toCompany: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const salesOrderIds = Array.from(
    new Set(
      intercompanyRows
        .map((inv) => inv.salesOrderId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  );

  const salesOrders = salesOrderIds.length
    ? await prisma.salesOrder.findMany({
        where: { id: { in: salesOrderIds } },
        select: {
          id: true,
          orderType: true,
          paymentMethod: true,
          paidAmount: true,
          taxRate: true,
          discount: true,
          discountType: true,
          notes: true,
          engineer: { select: { id: true, name: true } },
          customer: { select: { id: true, name: true } },
          items: { include: { product: true } },
        },
      })
    : [];

  const salesOrderMap = new Map(salesOrders.map((so) => [so.id, so]));

  const intercompany = intercompanyRows.map((inv) => {
    const so = inv.salesOrderId ? salesOrderMap.get(inv.salesOrderId) : undefined;
    return {
      ...inv,
      items: so?.items ?? [],
      customer: so?.customer ? { id: so.customer.id, name: so.customer.name } : null,
      engineer: so?.engineer ? { id: so.engineer.id, name: so.engineer.name } : null,
      orderType: so?.orderType,
      paymentMethod: so?.paymentMethod,
      paidAmount: so?.paidAmount,
      taxRate: so?.taxRate,
      discount: so?.discount,
      discountType: so?.discountType,
    };
  });

  const statusCounts = Object.fromEntries(byStatus.map((row) => [row.status, row._count._all]));
  return {
    orders: purchases,
    intercompany,
    // The cards above the table describe everything that matched the filter,
    // not the rows that happened to arrive on this page.
    total,
    stats: {
      totalOrders: total,
      totalValue: Number(totals._sum.total ?? 0) + Number(totals._sum.shippingCost ?? 0),
      received: statusCounts.RECEIVED ?? 0,
      pending: total - (statusCounts.RECEIVED ?? 0) - (statusCounts.CANCELLED ?? 0),
    },
    page: paged ? Number(filters.page) : 1,
    pageSize: paged ? pageSize : total,
  };
}
