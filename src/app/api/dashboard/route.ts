import { withApiErrors, authFailure } from "@/lib/api-errors";
import { shortCacheGet, shortCacheSet } from "@/lib/short-cache";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewPage } from "@/lib/permissions-server";
import {
  formatEgyptDateISO,
  parseEgyptDateTimeLocal,
  startOfEgyptDay,
  startOfEgyptMonth,
} from "@/lib/datetime";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import {
  OPEN_REQUEST_STATUSES,
  buildAlerts,
  buildEngineerWorkload,
  buildExpiringContracts,
  expiringContractWhere,
  toRecentRequestViews,
  type MachineStatusCounts,
} from "@/lib/dashboard";
import {
  ageReceivables,
  changePct,
  round2,
  sortAlertsByMoney,
  summariseMargin,
  type MoneyAlert,
} from "@/lib/dashboard-finance";

/**
 * The dashboard, in two shapes.
 *
 * An engineer gets the queue he works from. Everyone else — the manager and the
 * two accountants who run the group — gets the money: what is in the treasury
 * now, who owes us and for how long, what the month sold and what it cost, and
 * what is sitting on the shelf. The old version counted open service requests
 * and showed nothing about cash, debt or stock, so a manager could read every
 * card and still not know the position.
 *
 * Every block is permission-gated by the page it belongs to, so a role that
 * cannot open the treasury does not receive the treasury's numbers either.
 */

type PeriodKey = "all" | "month" | "last_month" | "last30" | "last90" | "today";

const PERIOD_KEYS: PeriodKey[] = ["all", "month", "last_month", "last30", "last90", "today"];

const DEAD_STOCK_DAYS = 90;

/** Start of the month `delta` months away from the month containing `date`, in Egypt time. */
function shiftMonthStart(date: Date, delta: number): Date {
  const [year, month] = formatEgyptDateISO(date).split("-").map(Number);
  const total = year * 12 + (month - 1) + delta;
  const shiftedYear = Math.floor(total / 12);
  const shiftedMonth = (total % 12) + 1;
  return parseEgyptDateTimeLocal(
    `${shiftedYear}-${String(shiftedMonth).padStart(2, "0")}-01T00:00`,
  );
}

interface PeriodRange {
  key: PeriodKey;
  from: Date;
  /** Exclusive end. */
  to: Date;
  previousFrom: Date;
  previousTo: Date;
  /** True when the comparison window is the calendar month before this one. */
  previousIsMonth: boolean;
}

function resolvePeriod(key: PeriodKey, now: Date): PeriodRange {
  const monthStart = startOfEgyptMonth(now);
  const previousMonthStart = shiftMonthStart(monthStart, -1);
  const day = 86_400_000;

  switch (key) {
    // Every period the system has ever recorded. A filter that hides older
    // months by default makes the reader think the book starts this month.
    case "all":
      return {
        key,
        from: parseEgyptDateTimeLocal("2000-01-01T00:00"),
        // The far end has to be as open as the near end. Ending "all time" at
        // this minute left a future-dated invoice out of the movement while its
        // cash sat inside the treasury balance, and the card showed two cash
        // figures 500 apart on the same screen.
        to: parseEgyptDateTimeLocal("2100-01-01T00:00"),
        // Nothing to compare against: the whole book is the window.
        previousFrom: parseEgyptDateTimeLocal("2000-01-01T00:00"),
        previousTo: parseEgyptDateTimeLocal("2000-01-01T00:00"),
        previousIsMonth: false,
      };
    case "last_month":
      return {
        key,
        from: previousMonthStart,
        to: monthStart,
        previousFrom: shiftMonthStart(monthStart, -2),
        previousTo: previousMonthStart,
        previousIsMonth: true,
      };
    case "last30":
      return {
        key,
        from: new Date(now.getTime() - 30 * day),
        to: now,
        previousFrom: new Date(now.getTime() - 60 * day),
        previousTo: new Date(now.getTime() - 30 * day),
        previousIsMonth: false,
      };
    case "last90":
      return {
        key,
        from: new Date(now.getTime() - 90 * day),
        to: now,
        previousFrom: new Date(now.getTime() - 180 * day),
        previousTo: new Date(now.getTime() - 90 * day),
        previousIsMonth: false,
      };
    case "today": {
      const todayStart = startOfEgyptDay(now);
      return {
        key,
        from: todayStart,
        to: now,
        previousFrom: new Date(todayStart.getTime() - day),
        previousTo: todayStart,
        previousIsMonth: false,
      };
    }
    case "month":
    default:
      return {
        key: "month",
        from: monthStart,
        to: now,
        previousFrom: previousMonthStart,
        previousTo: monthStart,
        previousIsMonth: true,
      };
  }
}

interface CompanySalesRow {
  companyId: string;
  total: number;
  vat: number;
  tradeInTotal: number;
  orders: number;
}

interface CompanyCostRow {
  companyId: string;
  cost: number;
}

interface CompanyStockRow {
  companyId: string;
  value: number;
  items: number;
}

interface StockHealthRow {
  negative: number;
  low: number;
  negativeValue: number;
}

interface OpenInvoiceRaw {
  id: string;
  customerId: string;
  orderDate: Date;
  remaining: number;
}

/** Sales totals per company with VAT taken out, for the period. */
async function loadSales(companyId: string | null, from: Date, to: Date) {
  const rows = await prisma.$queryRaw<CompanySalesRow[]>`
    SELECT o."companyId" AS "companyId",
           COALESCE(SUM(o.total), 0)::float8 AS "total",
           COALESCE(SUM(
             CASE WHEN o."isTaxInvoice" AND o."taxRate" > 0
                  THEN o.total - (o.total / (1 + o."taxRate" / 100))
                  ELSE 0 END
           ), 0)::float8 AS "vat",
           COALESCE(SUM(o."tradeInTotal"), 0)::float8 AS "tradeInTotal",
           COUNT(*)::int AS "orders"
    FROM public."SalesOrder" o
    WHERE o.status NOT IN ('DRAFT', 'CANCELLED')
      AND o."orderDate" >= ${from}
      AND o."orderDate" < ${to}
      AND (${companyId}::text IS NULL OR o."companyId" = ${companyId}::text)
    GROUP BY 1
  `;

  const costs = await prisma.$queryRaw<CompanyCostRow[]>`
    SELECT o."companyId" AS "companyId",
           COALESCE(SUM(i.quantity * COALESCE(p."purchasePrice", 0)), 0)::float8 AS "cost"
    FROM public."SalesOrderItem" i
    JOIN public."SalesOrder" o ON o.id = i."salesOrderId"
    JOIN public."Product" p ON p.id = i."productId"
    WHERE o.status NOT IN ('DRAFT', 'CANCELLED')
      AND o."orderDate" >= ${from}
      AND o."orderDate" < ${to}
      AND (${companyId}::text IS NULL OR o."companyId" = ${companyId}::text)
    GROUP BY 1
  `;

  const returns = await prisma.returnTransaction.groupBy({
    by: ["companyId"],
    where: {
      type: "SALE_RETURN",
      status: { in: ["APPROVED", "COMPLETED"] },
      createdAt: { gte: from, lt: to },
      ...(companyId ? { companyId } : {}),
    },
    _sum: { total: true, taxAmount: true },
  });

  // The cost of the units that came back. A return takes its goods out of
  // cost of goods sold, so the margin card has to net the same cost the ledger
  // reversed, otherwise the card reports a margin the books do not show.
  // The line's stored cost is what the invoice posted; MAX() only picks between
  // duplicate lines of the same product, and a return is refused when those
  // lines carry different costs.
  const returnedCosts = await prisma.$queryRaw<{ companyId: string; cost: number }[]>`
    WITH line_cost AS (
      SELECT "salesOrderId", "productId", MAX("unitCost") AS "unitCost"
      FROM "SalesOrderItem"
      GROUP BY 1, 2
    )
    SELECT r."companyId" AS "companyId",
           COALESCE(SUM(r."quantity" * COALESCE(lc."unitCost", p."purchasePrice", 0)), 0)::float8 AS "cost"
    FROM "ReturnTransaction" r
    LEFT JOIN line_cost lc
      ON lc."salesOrderId" = r."salesOrderId" AND lc."productId" = r."productId"
    LEFT JOIN "Product" p ON p.id = r."productId"
    WHERE r."type" = 'SALE_RETURN'
      AND r."status" IN ('APPROVED', 'COMPLETED')
      AND r."createdAt" >= ${from}
      AND r."createdAt" < ${to}
      AND (${companyId}::text IS NULL OR r."companyId" = ${companyId}::text)
    GROUP BY 1
  `;
  const returnedCostByCompany = new Map(
    returnedCosts.map((row) => [row.companyId, Number(row.cost ?? 0)]),
  );

  const costByCompany = new Map(costs.map((row) => [row.companyId, Number(row.cost)]));
  const returnsByCompany = new Map(
    returns.map((row) => [
      row.companyId,
      Number(row._sum.total ?? 0) - Number(row._sum.taxAmount ?? 0),
    ]),
  );

  const perCompany = rows.map((row) => {
    const netSales = Number(row.total) - Number(row.vat);
    const returnsNet = returnsByCompany.get(row.companyId) ?? 0;
    const revenue = netSales - Number(row.tradeInTotal) - returnsNet;
    const cost = round2(
      (costByCompany.get(row.companyId) ?? 0) - (returnedCostByCompany.get(row.companyId) ?? 0),
    );
    return {
      companyId: row.companyId,
      orders: Number(row.orders),
      netSales: round2(netSales),
      returns: round2(returnsNet),
      tradeIn: round2(Number(row.tradeInTotal)),
      ...summariseMargin(revenue, cost),
    };
  });

  const totals = perCompany.reduce(
    (acc, row) => ({
      orders: acc.orders + row.orders,
      netSales: acc.netSales + row.netSales,
      returns: acc.returns + row.returns,
      tradeIn: acc.tradeIn + row.tradeIn,
      revenue: acc.revenue + row.revenue,
      cost: acc.cost + row.cost,
    }),
    { orders: 0, netSales: 0, returns: 0, tradeIn: 0, revenue: 0, cost: 0 },
  );

  const margin = summariseMargin(totals.revenue, totals.cost);
  return {
    perCompany,
    totals: {
      orders: totals.orders,
      netSales: round2(totals.netSales),
      returns: round2(totals.returns),
      tradeIn: round2(totals.tradeIn),
      revenue: margin.revenue,
      cost: margin.cost,
      margin: margin.margin,
      marginPct: margin.marginPct,
    },
  };
}

async function loadStock(companyId: string | null, now: Date) {
  const deadCutoff = new Date(now.getTime() - DEAD_STOCK_DAYS * 86_400_000);

  const values = await prisma.$queryRaw<CompanyStockRow[]>`
    SELECT w."companyId" AS "companyId",
           COALESCE(SUM(wi.quantity * COALESCE(p."purchasePrice", 0)), 0)::float8 AS "value",
           COUNT(*)::int AS "items"
    FROM public."WarehouseInventory" wi
    JOIN public."Warehouse" w ON w.id = wi."warehouseId"
    JOIN public."Product" p ON p.id = wi."productId"
    WHERE (${companyId}::text IS NULL OR w."companyId" = ${companyId}::text)
    GROUP BY 1
  `;

  const dead = await prisma.$queryRaw<CompanyStockRow[]>`
    SELECT w."companyId" AS "companyId",
           COALESCE(SUM(wi.quantity * COALESCE(p."purchasePrice", 0)), 0)::float8 AS "value",
           COUNT(*)::int AS "items"
    FROM public."WarehouseInventory" wi
    JOIN public."Warehouse" w ON w.id = wi."warehouseId"
    JOIN public."Product" p ON p.id = wi."productId"
    WHERE wi.quantity > 0
      AND (${companyId}::text IS NULL OR w."companyId" = ${companyId}::text)
      AND NOT EXISTS (
        SELECT 1
        FROM public."SalesOrderItem" i
        JOIN public."SalesOrder" o ON o.id = i."salesOrderId"
        WHERE i."productId" = p.id
          AND o.status NOT IN ('DRAFT', 'CANCELLED')
          AND o."orderDate" >= ${deadCutoff}
      )
    GROUP BY 1
  `;

  const health = await prisma.$queryRaw<StockHealthRow[]>`
    SELECT
      COUNT(*) FILTER (WHERE wi.quantity < 0)::int AS "negative",
      COUNT(*) FILTER (
        WHERE wi.quantity > 0 AND p."isActive" AND wi.quantity <= COALESCE(p."minStock", 5)
      )::int AS "low",
      COALESCE(SUM(
        CASE WHEN wi.quantity < 0 THEN wi.quantity * COALESCE(p."purchasePrice", 0) ELSE 0 END
      ), 0)::float8 AS "negativeValue"
    FROM public."WarehouseInventory" wi
    JOIN public."Product" p ON p.id = wi."productId"
    JOIN public."Warehouse" w ON w.id = wi."warehouseId"
    WHERE (${companyId}::text IS NULL OR w."companyId" = ${companyId}::text)
  `;

  const deadByCompany = new Map(dead.map((row) => [row.companyId, row]));
  const perCompany = values.map((row) => ({
    companyId: row.companyId,
    value: round2(Number(row.value)),
    items: Number(row.items),
    deadValue: round2(Number(deadByCompany.get(row.companyId)?.value ?? 0)),
    deadItems: Number(deadByCompany.get(row.companyId)?.items ?? 0),
  }));

  const totals = perCompany.reduce(
    (acc, row) => ({
      value: acc.value + row.value,
      items: acc.items + row.items,
      deadValue: acc.deadValue + row.deadValue,
      deadItems: acc.deadItems + row.deadItems,
    }),
    { value: 0, items: 0, deadValue: 0, deadItems: 0 },
  );

  return {
    perCompany,
    totals: {
      ...totals,
      value: round2(totals.value),
      deadValue: round2(totals.deadValue),
      low: Number(health[0]?.low ?? 0),
      negative: Number(health[0]?.negative ?? 0),
      negativeValue: round2(Number(health[0]?.negativeValue ?? 0)),
      deadCutoffDays: DEAD_STOCK_DAYS,
    },
  };
}

async function loadReceivables(companyId: string | null, now: Date) {
  const [ledger, invoices] = await Promise.all([
    prisma.customerLedger.findMany({
      where: { balance: { gt: 0 }, ...(companyId ? { companyId } : {}) },
      select: {
        customerId: true,
        companyId: true,
        balance: true,
        customer: { select: { name: true } },
        company: { select: { name: true, nameAr: true } },
      },
    }),
    prisma.$queryRaw<OpenInvoiceRaw[]>`
      SELECT o.id,
             o."customerId" AS "customerId",
             o."orderDate" AS "orderDate",
             (o.total - o."paidAmount" - o."creditUsed")::float8 AS "remaining"
      FROM public."SalesOrder" o
      WHERE o.status NOT IN ('DRAFT', 'CANCELLED')
        AND (o.total - o."paidAmount" - o."creditUsed") > 0.01
        AND (${companyId}::text IS NULL OR o."companyId" = ${companyId}::text)
      ORDER BY o."orderDate" ASC
    `,
  ]);

  const summary = ageReceivables(
    ledger.map((row) => ({
      customerId: row.customerId,
      customerName: row.customer.name,
      companyId: row.companyId,
      companyName: row.company?.nameAr || row.company?.name || null,
      balance: Number(row.balance),
    })),
    invoices.map((row) => ({
      id: row.id,
      customerId: row.customerId,
      orderDate: row.orderDate,
      remaining: Number(row.remaining),
    })),
    now,
  );

  const overdue90Customers = summary.top.filter(
    (row) => row.oldestDays !== null && row.oldestDays > 90,
  ).length;

  return { ...summary, overdue90Customers };
}

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("dashboard");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    const requestedCompanyId = searchParams.get("companyId")?.trim() || null;
    const requestedPeriod = (searchParams.get("period") ?? "month") as PeriodKey;
    const periodKey: PeriodKey = PERIOD_KEYS.includes(requestedPeriod) ? requestedPeriod : "month";

    const userRole = (user as { role?: string }).role ?? "";
    const now = new Date();
    const period = resolvePeriod(periodKey, now);
    const todayStart = startOfEgyptDay(now);
    const openStatuses = [...OPEN_REQUEST_STATUSES];

    // A company-scoped user only ever sees their own company; a group-level
    // user sees the group, or the one company they picked.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const companies = await prisma.company.findMany({
      where: scopeCompanyId ? { id: scopeCompanyId } : undefined,
      orderBy: { name: "asc" },
      select: { id: true, name: true, nameAr: true },
    });
    const companyId = scopeCompanyId
      ? scopeCompanyId
      : requestedCompanyId && companies.some((company) => company.id === requestedCompanyId)
        ? requestedCompanyId
        : null;
    // Thirty seconds of reuse: the figures on this page are read far more often
    // than they change, and a repeat load should not pay for the whole batch.
    const dashboardCacheKey = `dashboard:${(user as { id?: string }).id ?? ""}:${userRole}:${companyId ?? "all"}:${periodKey}`;
    const cachedDashboard = shortCacheGet<Record<string, unknown>>(dashboardCacheKey);
    if (cachedDashboard) return NextResponse.json({ ...cachedDashboard, cached: true });

    const companyFilter = companyId ? { companyId } : {};

    const engineer =
      userRole === "ENGINEER"
        ? await prisma.engineer.findUnique({
            where: { userId: user.id },
            select: { id: true, name: true },
          })
        : null;

    // ── Engineer view: the queue he works from, unchanged ────────────────────
    if (userRole === "ENGINEER") {
      const engineerId = engineer?.id ?? "__none__";
      const [myOpenRequests, myUrgentRequests, myVisits, myAssignedOpen, myRecentRequests] =
        await Promise.all([
          prisma.serviceRequest.count({ where: { engineerId, status: { in: openStatuses } } }),
          prisma.serviceRequest.count({
            where: { engineerId, status: { in: openStatuses }, priority: { in: ["URGENT", "EMERGENCY"] } },
          }),
          prisma.visit.count({ where: { engineerId, visitedAt: { gte: period.from } } }),
          prisma.serviceRequest.groupBy({
            by: ["engineerId"],
            where: { engineerId, status: { in: openStatuses } },
            _count: { _all: true },
          }),
          prisma.serviceRequest.findMany({
            where: { engineerId, status: { in: openStatuses } },
            orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
            take: 6,
            select: {
              id: true, requestNumber: true, description: true, priority: true, status: true, createdAt: true,
              customer: { select: { name: true } },
              machine: { select: { serialNumber: true } },
              engineer: { select: { name: true } },
            },
          }),
        ]);

      const payload = {
        role: userRole,
        view: "ENGINEER" as const,
        generatedAt: now.toISOString(),
        period: { key: period.key, from: period.from.toISOString(), to: period.to.toISOString() },
        companyId: null,
        companies: [],
        permissions: {},
        kpis: {
          openRequests: myOpenRequests,
          urgentRequests: myUrgentRequests,
          visitsThisPeriod: myVisits,
        },
        alerts: buildAlerts({
          urgentRequests: myUrgentRequests,
          unassignedRequests: 0,
          overdueInstallments: { count: 0, totalAmount: 0 },
          expiringContracts: [],
          lowStockItems: 0,
        }),
        recentRequests: toRecentRequestViews(myRecentRequests),
        engineerWorkload: buildEngineerWorkload(
          [{ engineerId, _count: { _all: myVisits } }],
          [{ engineerId, _count: { _all: myAssignedOpen[0]?._count._all ?? 0 } }],
          [{ id: engineer?.id ?? "__none__", name: engineer?.name ?? (user as { name?: string }).name ?? "—" }],
        ),
      };
      shortCacheSet(dashboardCacheKey, payload, 30_000);
      return NextResponse.json(payload);
    }

    // ── Permissions: each block belongs to a page ────────────────────────────
    const perms = (user as { permissions?: Parameters<typeof canViewPage>[0] }).permissions;
    const canView = (page: Parameters<typeof canViewPage>[1]) => (perms ? canViewPage(perms, page) : true);
    const show = {
      cash: canView("treasury"),
      receivables: canView("customers"),
      sales: canView("sales"),
      stock: canView("inventory"),
      contracts: canView("contracts"),
      companies: canView("companies"),
      purchases: canView("purchases"),
      payroll: canView("hrPayroll"),
      investors: canView("investors"),
    };

    // ── Cash ────────────────────────────────────────────────────────────────
    const treasuries = await prisma.treasury.findMany({
      where: { isActive: true, ...(companyId ? { companyId } : {}) },
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        currentBalance: true,
        companyId: true,
        company: { select: { name: true, nameAr: true } },
      },
      orderBy: [{ companyId: "asc" }, { name: "asc" }],
    });
    const treasuryIds = treasuries.map((treasury) => treasury.id);

    const movementWhere = (from: Date, to: Date) => ({
      status: "POSTED" as const,
      isDeleted: false,
      transactionDate: { gte: from, lt: to },
      ...(companyId ? { treasuryId: { in: treasuryIds } } : {}),
    });

    const [periodMovement, todayMovement] = await Promise.all([
      prisma.treasuryTransaction.groupBy({
        by: ["direction"],
        where: movementWhere(period.from, period.to),
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.treasuryTransaction.groupBy({
        by: ["direction"],
        where: movementWhere(todayStart, new Date(now.getTime() + 1)),
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);

    const sumFor = (rows: typeof periodMovement, direction: "IN" | "OUT") =>
      round2(Number(rows.find((row) => row.direction === direction)?._sum.amount ?? 0));
    const countFor = (rows: typeof periodMovement) =>
      rows.reduce((sum, row) => sum + Number(row._count._all ?? 0), 0);

    const cash = {
      total: round2(treasuries.reduce((sum, treasury) => sum + Number(treasury.currentBalance ?? 0), 0)),
      treasuries: treasuries.map((treasury) => ({
        id: treasury.id,
        name: treasury.name,
        code: treasury.code,
        type: treasury.type,
        balance: round2(Number(treasury.currentBalance ?? 0)),
        companyId: treasury.companyId,
        companyName: treasury.company?.nameAr || treasury.company?.name || null,
      })),
      in: sumFor(periodMovement, "IN"),
      out: sumFor(periodMovement, "OUT"),
      net: round2(sumFor(periodMovement, "IN") - sumFor(periodMovement, "OUT")),
      count: countFor(periodMovement),
      todayIn: sumFor(todayMovement, "IN"),
      todayOut: sumFor(todayMovement, "OUT"),
      todayCount: countFor(todayMovement),
      negative: treasuries
        .filter((treasury) => Number(treasury.currentBalance ?? 0) < 0)
        .map((treasury) => ({
          id: treasury.id,
          name: treasury.name,
          balance: round2(Number(treasury.currentBalance ?? 0)),
        })),
      negativeTotal: round2(
        treasuries
          .filter((treasury) => Number(treasury.currentBalance ?? 0) < 0)
          .reduce((sum, treasury) => sum + Number(treasury.currentBalance ?? 0), 0),
      ),
    };

    // ── Receivables, sales, stock, contracts ────────────────────────────────
    const [receivables, sales, previousSales, stock, activeContracts, expiredContracts, expiring30, expiring60, expiringList, machines, openRequests, negativeStockValue] =
      await Promise.all([
        show.receivables ? loadReceivables(companyId, now) : Promise.resolve(null),
        show.sales ? loadSales(companyId, period.from, period.to) : Promise.resolve(null),
        show.sales ? loadSales(companyId, period.previousFrom, period.previousTo) : Promise.resolve(null),
        show.stock ? loadStock(companyId, now) : Promise.resolve(null),
        prisma.contract.count({
          where: { status: "ACTIVE", startDate: { lte: now }, endDate: { gte: todayStart }, ...companyFilter },
        }),
        prisma.contract.count({
          where: { status: "ACTIVE", endDate: { lt: todayStart }, ...companyFilter },
        }),
        prisma.contract.count({ where: { ...expiringContractWhere(now), ...companyFilter } }),
        prisma.contract.count({
          where: {
            status: "ACTIVE",
            startDate: { lte: now },
            endDate: { gte: todayStart, lte: new Date(todayStart.getTime() + 60 * 86_400_000) },
            ...companyFilter,
          },
        }),
        prisma.contract.findMany({
          where: { ...expiringContractWhere(now), ...companyFilter },
          orderBy: { endDate: "asc" },
          take: 5,
          select: { id: true, contractNumber: true, endDate: true, customer: { select: { name: true } } },
        }),
        prisma.machine.groupBy({
          by: ["currentStatus"],
          where: companyId ? { companyId } : undefined,
          _count: { _all: true },
        }),
        prisma.serviceRequest.count({ where: { status: { in: openStatuses }, ...companyFilter } }),
        show.stock
          ? prisma.$queryRaw<{ value: number }[]>`
              SELECT COALESCE(SUM(wi.quantity * COALESCE(p."purchasePrice", 0)), 0)::float8 AS "value"
              FROM public."WarehouseInventory" wi
              JOIN public."Product" p ON p.id = wi."productId"
              JOIN public."Warehouse" w ON w.id = wi."warehouseId"
              WHERE wi.quantity < 0
                AND (${companyId}::text IS NULL OR w."companyId" = ${companyId}::text)
            `
          : Promise.resolve(null),
      ]);

    const machineStatuses: MachineStatusCounts = Object.fromEntries(
      machines.map((group) => [group.currentStatus, group._count._all]),
    );

    // ── Suppliers, payroll, investors, and the six-month trend ──────────────
    const trendFrom = shiftMonthStart(period.from, -5);
    const [
      supplierCount,
      openingEntries,
      purchaseTotals,
      supplierPayments,
      payrollRuns,
      employeeCount,
      investorRows,
      distributions,
      trendRevenue,
      trendCost,
      payableRows,
    ] = await Promise.all([
      show.purchases ? prisma.supplier.count({ where: companyFilter }) : Promise.resolve(0),
      show.purchases
        ? prisma.journalEntry.count({ where: { referenceType: "OPENING_BALANCE", ...companyFilter } })
        : Promise.resolve(0),
      show.purchases
        ? prisma.purchaseOrder.aggregate({
            where: {
              status: { notIn: ["DRAFT", "CANCELLED"] },
              orderDate: { gte: period.from, lt: period.to },
              ...companyFilter,
            },
            _sum: { total: true, shippingCost: true },
          })
        : Promise.resolve(null),
      show.purchases
        ? prisma.supplierPayment.aggregate({
            where: { paymentDate: { gte: period.from, lt: period.to }, ...(companyId ? { companyId } : {}) },
            _sum: { amount: true },
          })
        : Promise.resolve(null),
      show.payroll
        ? prisma.payrollRun.findMany({
            where: companyFilter,
            orderBy: { createdAt: "desc" },
            take: 6,
            select: {
              status: true,
              totalNet: true,
              totalPaid: true,
              disbursedAt: true,
              Period: { select: { month: true, year: true } },
            },
          })
        : Promise.resolve([]),
      show.payroll ? prisma.employee.count({ where: companyFilter }) : Promise.resolve(0),
      show.investors
        ? prisma.investor.findMany({ where: companyFilter, select: { investedAmount: true, isActive: true } })
        : Promise.resolve([]),
      show.investors
        ? prisma.investorDistribution.findMany({
            where: companyId ? { investor: { companyId } } : {},
            select: { amount: true, paidAt: true },
          })
        : Promise.resolve([]),
      show.sales
        ? prisma.$queryRaw<{ month: string; revenue: number }[]>`
            SELECT to_char(date_trunc('month', o."orderDate"), 'YYYY-MM') AS "month",
                   COALESCE(SUM(
                     CASE WHEN o."isTaxInvoice" AND o."taxRate" > 0
                          THEN o.total / (1 + o."taxRate" / 100)
                          ELSE o.total END
                   ), 0)::float8 AS "revenue"
            FROM public."SalesOrder" o
            WHERE o.status NOT IN ('DRAFT', 'CANCELLED')
              AND o."orderDate" >= ${trendFrom}
              AND o."orderDate" < ${period.to}
              AND (${companyId}::text IS NULL OR o."companyId" = ${companyId}::text)
            GROUP BY 1
            ORDER BY 1
          `
        : Promise.resolve([]),
      show.sales
        ? prisma.$queryRaw<{ month: string; cost: number }[]>`
            SELECT to_char(date_trunc('month', o."orderDate"), 'YYYY-MM') AS "month",
                   COALESCE(SUM(i.quantity * COALESCE(p."purchasePrice", 0)), 0)::float8 AS "cost"
            FROM public."SalesOrderItem" i
            JOIN public."SalesOrder" o ON o.id = i."salesOrderId"
            JOIN public."Product" p ON p.id = i."productId"
            WHERE o.status NOT IN ('DRAFT', 'CANCELLED')
              AND o."orderDate" >= ${trendFrom}
              AND o."orderDate" < ${period.to}
              AND (${companyId}::text IS NULL OR o."companyId" = ${companyId}::text)
            GROUP BY 1
            ORDER BY 1
          `
        : Promise.resolve([]),
      show.purchases
        ? prisma.$queryRaw<{ payable: number }[]>`
            SELECT COALESCE(SUM(i.credit - i.debit), 0)::float8 AS "payable"
            FROM public."JournalEntryItem" i
            JOIN public."JournalEntry" j ON j.id = i."journalEntryId"
            JOIN public."Account" a ON a.id = i."accountId"
            WHERE a.code = '2001'
              AND (${companyId}::text IS NULL OR j."companyId" = ${companyId}::text)
          `
        : Promise.resolve([]),
    ]);

    const pendingPayroll = payrollRuns.filter(
      (run) => run.status === "APPROVED" || run.status === "LOCKED",
    );
    const payrollNetDue = pendingPayroll.reduce(
      (sum, run) => sum + Math.max(0, Number(run.totalNet ?? 0) - Number(run.totalPaid ?? 0)),
      0,
    );
    const latestRun = payrollRuns[0] ?? null;
    const paidDistributions = distributions.filter((row) => row.paidAt !== null);

    const trendMap = new Map<string, { revenue: number; cost: number }>();
    for (const row of trendRevenue) {
      trendMap.set(row.month, { revenue: Number(row.revenue), cost: 0 });
    }
    for (const row of trendCost) {
      const entry = trendMap.get(row.month) ?? { revenue: 0, cost: 0 };
      entry.cost = Number(row.cost);
      trendMap.set(row.month, entry);
    }
    const trend = [...trendMap.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, value]) => ({
        month,
        revenue: round2(value.revenue),
        margin: round2(value.revenue - value.cost),
      }));

    const companyName = (id: string | null) => {
      const match = companies.find((company) => company.id === id);
      return match?.nameAr || match?.name || null;
    };

    const withCompanyNames = <T extends { companyId: string | null }>(rows: T[]) =>
      rows.map((row) => ({ ...row, companyName: companyName(row.companyId) }));

    // ── Alerts, ordered by what they cost ───────────────────────────────────
    const alerts: MoneyAlert[] = [];
    if (show.cash && cash.negative.length > 0) {
      alerts.push({
        kind: "NEGATIVE_TREASURY",
        severity: "HIGH",
        count: cash.negative.length,
        amount: Math.abs(cash.negativeTotal),
        href: "/treasury",
      });
    }
    if (show.stock && stock && stock.totals.negative > 0) {
      alerts.push({
        kind: "NEGATIVE_STOCK",
        severity: "HIGH",
        count: stock.totals.negative,
        amount: Math.abs(Number(negativeStockValue?.[0]?.value ?? 0)),
        href: "/reports/negative-stock",
      });
    }
    if (show.receivables && receivables) {
      const over90 = receivables.buckets.find((bucket) => bucket.key === "90+")?.amount ?? 0;
      if (over90 > 0) {
        alerts.push({
          kind: "OVERDUE_RECEIVABLES",
          severity: "HIGH",
          count: receivables.overdue90Customers,
          amount: over90,
          href: "/customers",
        });
      }
    }
    if (show.contracts && expiredContracts > 0) {
      alerts.push({
        kind: "CONTRACTS_EXPIRED",
        severity: "HIGH",
        count: expiredContracts,
        href: "/contracts?filter=expired",
      });
    }
    if (show.contracts && expiring30 > 0) {
      alerts.push({
        kind: "CONTRACTS_EXPIRING",
        severity: "MEDIUM",
        count: expiring30,
        href: "/contracts?filter=expiring",
      });
    }
    if (show.stock && stock && stock.totals.low > 0) {
      alerts.push({
        kind: "LOW_STOCK",
        severity: "MEDIUM",
        count: stock.totals.low,
        href: "/inventory?filter=low",
      });
    }
    if (show.stock && stock && stock.totals.deadValue > 0) {
      alerts.push({
        kind: "DEAD_STOCK",
        severity: "MEDIUM",
        count: stock.totals.deadItems,
        amount: stock.totals.deadValue,
        href: "/inventory",
      });
    }
    if (openRequests > 0) {
      alerts.push({
        kind: "OPEN_REQUESTS",
        severity: "MEDIUM",
        count: openRequests,
        href: "/service-requests?scope=open",
      });
    }

    const previousTotals = previousSales?.totals;
    const salesPayload =
      sales && previousTotals
        ? {
            ...sales.totals,
            marginPct: sales.totals.marginPct,
            previous: {
              revenue: previousTotals.revenue,
              margin: previousTotals.margin,
              orders: previousTotals.orders,
              marginPct: previousTotals.marginPct,
            },
            revenueChangePct: changePct(sales.totals.revenue, previousTotals.revenue),
            marginChangePct: changePct(sales.totals.margin, previousTotals.margin),
            byCompany: withCompanyNames(sales.perCompany),
            previousIsMonth: period.previousIsMonth,
          }
        : null;

    const payload = {
      role: userRole,
      view: "MANAGEMENT" as const,
      generatedAt: now.toISOString(),
      period: {
        key: period.key,
        from: period.from.toISOString(),
        to: period.to.toISOString(),
        previousFrom: period.previousFrom.toISOString(),
        previousTo: period.previousTo.toISOString(),
        previousIsMonth: period.previousIsMonth,
      },
      companyId,
      companies: companies.map((company) => ({
        id: company.id,
        name: company.name,
        nameAr: company.nameAr,
      })),
      permissions: show,
      cash: show.cash ? cash : null,
      receivables: receivables
        ? { ...receivables, top: withCompanyNames(receivables.top) }
        : null,
      sales: salesPayload,
      stock: stock ? { ...stock.totals, byCompany: withCompanyNames(stock.perCompany) } : null,
      contracts: {
        active: activeContracts,
        expiredButActive: expiredContracts,
        expiring30,
        expiring60,
        openRequests,
        expiringList: buildExpiringContracts(expiringList, now),
      },
      machines: machineStatuses,
      suppliers: show.purchases
        ? {
            count: supplierCount,
            openingPosted: openingEntries > 0,
            payable: openingEntries > 0 ? round2(Number(payableRows[0]?.payable ?? 0)) : null,
            purchases: round2(
              Number(purchaseTotals?._sum.total ?? 0) + Number(purchaseTotals?._sum.shippingCost ?? 0),
            ),
            payments: round2(Number(supplierPayments?._sum.amount ?? 0)),
          }
        : null,
      payroll: show.payroll
        ? {
            employees: employeeCount,
            netDue: round2(payrollNetDue),
            pendingRuns: pendingPayroll.length,
            latest: latestRun
              ? {
                  period: `${String(latestRun.Period.month).padStart(2, "0")}/${latestRun.Period.year}`,
                  status: latestRun.status,
                  net: round2(Number(latestRun.totalNet ?? 0)),
                  paid: round2(Number(latestRun.totalPaid ?? 0)),
                }
              : null,
          }
        : null,
      investors: show.investors
        ? {
            count: investorRows.filter((row) => row.isActive).length,
            capital: round2(investorRows.reduce((sum, row) => sum + Number(row.investedAmount ?? 0), 0)),
            distributed: round2(paidDistributions.reduce((sum, row) => sum + Number(row.amount ?? 0), 0)),
            pending: round2(
              distributions
                .filter((row) => row.paidAt === null)
                .reduce((sum, row) => sum + Number(row.amount ?? 0), 0),
            ),
            lastDistributionAt:
              paidDistributions
                .map((row) => row.paidAt as Date)
                .sort((a, b) => b.getTime() - a.getTime())[0]?.toISOString() ?? null,
          }
        : null,
      trend,
      alerts: sortAlertsByMoney(alerts),
    };
    shortCacheSet(dashboardCacheKey, payload, 30_000);
    return NextResponse.json(payload);
  } catch (error) {
    console.error("[dashboard]", error);
    return NextResponse.json(
      { error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" },
      { status: 500 },
    );
  }
}

export const GET = withApiErrors(GET__raw);
