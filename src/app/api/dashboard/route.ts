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
import { liveMovementSums } from "@/lib/treasury-live";
import { buildCustomerCompanyBalances } from "@/lib/customer-company-balance";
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
  /** The shelf at cost, counting only rows that actually hold goods. */
  positiveValue: number;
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
           COALESCE(SUM(i.quantity * COALESCE(i."unitCost", p."purchasePrice", 0)), 0)::float8 AS "cost"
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
      vat: round2(Number(row.vat)),
      returns: round2(returnsNet),
      tradeIn: round2(Number(row.tradeInTotal)),
      ...summariseMargin(revenue, cost),
    };
  });

  const totals = perCompany.reduce(
    (acc, row) => ({
      orders: acc.orders + row.orders,
      vat: acc.vat + row.vat,
      netSales: acc.netSales + row.netSales,
      returns: acc.returns + row.returns,
      tradeIn: acc.tradeIn + row.tradeIn,
      revenue: acc.revenue + row.revenue,
      cost: acc.cost + row.cost,
    }),
    { orders: 0, vat: 0, netSales: 0, returns: 0, tradeIn: 0, revenue: 0, cost: 0 },
  );

  const margin = summariseMargin(totals.revenue, totals.cost);
  return {
    perCompany,
    totals: {
      orders: totals.orders,
      vat: round2(totals.vat),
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
      ), 0)::float8 AS "negativeValue",
      COALESCE(SUM(
        CASE WHEN wi.quantity > 0 THEN wi.quantity * COALESCE(p."purchasePrice", 0) ELSE 0 END
      ), 0)::float8 AS "positiveValue"
    FROM public."WarehouseInventory" wi
    JOIN public."Product" p ON p.id = wi."productId"
    JOIN public."Warehouse" w ON w.id = wi."warehouseId"
    WHERE (${companyId}::text IS NULL OR w."companyId" = ${companyId}::text)
  `;

  // A machine standing in the warehouse is stock, and it is the largest thing
  // on the shelf in this business. It lives on its own row (Machine.purchasePrice)
  // and never enters WarehouseInventory, so the value card used to report the
  // spare parts alone: in the live book 203,000 of 205,400 was missing.
  const machines = await prisma.$queryRaw<CompanyStockRow[]>`
    SELECT m."companyId" AS "companyId",
           COALESCE(SUM(COALESCE(m."purchasePrice", 0)), 0)::float8 AS "value",
           COUNT(*)::int AS "items"
    FROM public."Machine" m
    WHERE m."currentStatus" = 'IN_WAREHOUSE'
      AND (${companyId}::text IS NULL OR m."companyId" = ${companyId}::text)
    GROUP BY 1
  `;

  const deadByCompany = new Map(dead.map((row) => [row.companyId, row]));
  const machinesByCompany = new Map(machines.map((row) => [row.companyId, row]));
  const companyIds = new Set<string>([
    ...values.map((row) => row.companyId),
    ...machines.map((row) => row.companyId),
  ]);
  const perCompany = [...companyIds].map((companyId) => {
    const parts = values.find((row) => row.companyId === companyId);
    const machineRow = machinesByCompany.get(companyId);
    const partsValue = round2(Number(parts?.value ?? 0));
    const machinesValue = round2(Number(machineRow?.value ?? 0));
    return {
      companyId,
      value: partsValue,
      items: Number(parts?.items ?? 0),
      machinesValue,
      machinesItems: Number(machineRow?.items ?? 0),
      totalValue: round2(partsValue + machinesValue),
      deadValue: round2(Number(deadByCompany.get(companyId)?.value ?? 0)),
      deadItems: Number(deadByCompany.get(companyId)?.items ?? 0),
    };
  });

  const totals = perCompany.reduce(
    (acc, row) => ({
      value: acc.value + row.value,
      items: acc.items + row.items,
      machinesValue: acc.machinesValue + row.machinesValue,
      machinesItems: acc.machinesItems + row.machinesItems,
      totalValue: acc.totalValue + row.totalValue,
      deadValue: acc.deadValue + row.deadValue,
      deadItems: acc.deadItems + row.deadItems,
    }),
    { value: 0, items: 0, machinesValue: 0, machinesItems: 0, totalValue: 0, deadValue: 0, deadItems: 0 },
  );

  // The dead share is measured against the goods actually on the shelf. Divided
  // by the net value (which carries the negative rows) it read 129.9% on the
  // live book — a number no reader can believe.
  const positiveValue = round2(Number(health[0]?.positiveValue ?? 0));
  const deadPct = positiveValue > 0 ? round2((totals.deadValue / positiveValue) * 100) : null;

  return {
    perCompany,
    totals: {
      ...totals,
      value: round2(totals.value),
      machinesValue: round2(totals.machinesValue),
      totalValue: round2(totals.totalValue),
      deadValue: round2(totals.deadValue),
      deadPct,
      positiveValue,
      low: Number(health[0]?.low ?? 0),
      negative: Number(health[0]?.negative ?? 0),
      negativeValue: round2(Number(health[0]?.negativeValue ?? 0)),
      deadCutoffDays: DEAD_STOCK_DAYS,
    },
  };
}

/**
 * Customer debt, read the way the customers screen reads it.
 *
 * `Customer.remainingDebt` is the figure that screen prints and the statement
 * reconciles against. `CustomerLedger.balance` is a cache that drifted (the
 * note on `buildCustomerCompanyBalances` records 50 of 2,508 rows wrong), so the
 * dashboard stops reading it. The company split comes from the same batch
 * function the balances page calls, so the two screens cannot disagree.
 */
async function loadReceivables(
  companyId: string | null,
  now: Date,
  companies: { id: string; name: string; nameAr: string | null }[],
) {
  const [debtors, invoices] = await Promise.all([
    prisma.customer.findMany({
      where: { remainingDebt: { not: 0 } },
      select: {
        id: true,
        name: true,
        remainingDebt: true,
        companyId: true,
        ledgers: { select: { companyId: true } },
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

  const split = await buildCustomerCompanyBalances(
    debtors.map((customer) => ({
      id: customer.id,
      remainingDebt: customer.remainingDebt,
      companyId: customer.companyId,
      ledgerCompanyIds: customer.ledgers.map((ledger) => ledger.companyId),
    })),
  );

  const companyName = (id: string | null) => {
    if (!id) return null;
    const match = companies.find((company) => company.id === id);
    return match?.nameAr || match?.name || null;
  };

  // One row per customer per company, exactly as the balances page splits them,
  // plus a row for whatever the movements do not explain.
  const rows: Array<{
    customerId: string;
    customerName: string;
    companyId: string | null;
    companyName: string | null;
    balance: number;
  }> = [];
  for (const debtor of debtors) {
    const balances = split.get(debtor.id);
    if (!balances) continue;
    for (const row of balances.byCompany) {
      if (row.balance === 0) continue;
      if (companyId && row.companyId !== companyId) continue;
      rows.push({
        customerId: debtor.id,
        customerName: debtor.name,
        companyId: row.companyId,
        companyName: companyName(row.companyId),
        balance: round2(row.balance),
      });
    }
    if (!companyId && Math.abs(balances.unallocated) > 0.005) {
      rows.push({
        customerId: debtor.id,
        customerName: debtor.name,
        companyId: null,
        companyName: null,
        balance: round2(balances.unallocated),
      });
    }
  }

  const summary = ageReceivables(
    rows,
    invoices.map((row) => ({
      id: row.id,
      customerId: row.customerId,
      orderDate: row.orderDate,
      remaining: Number(row.remaining),
    })),
    now,
  );

  // Counted over every debtor, not over the ten the table prints: the alert used
  // to report the top-ten slice as if it were the whole book.
  const oldestInvoiceByCustomer = new Map<string, Date>();
  for (const invoice of invoices) {
    const date = new Date(invoice.orderDate);
    const current = oldestInvoiceByCustomer.get(invoice.customerId);
    if (!current || date < current) oldestInvoiceByCustomer.set(invoice.customerId, date);
  }
  const ageInDays = (date: Date) => Math.max(0, Math.floor((now.getTime() - date.getTime()) / 86_400_000));
  const owing = new Map<string, number>();
  for (const row of rows) {
    if (row.balance <= 0) continue;
    owing.set(row.customerId, (owing.get(row.customerId) ?? 0) + row.balance);
  }
  let overdue30Customers = 0;
  let overdue30Amount = 0;
  let overdue90Customers = 0;
  for (const [customerId, balance] of owing) {
    const oldest = oldestInvoiceByCustomer.get(customerId);
    if (!oldest) continue;
    const days = ageInDays(oldest);
    if (days > 30) overdue30Customers += 1;
    if (days > 90) {
      overdue90Customers += 1;
      overdue30Amount += balance;
    }
  }

  // Money the customer left with us is debt too, on the other side. The card
  // used to drop every negative balance, so a credit customer simply vanished.
  const creditRows = rows.filter((row) => row.balance < 0);
  const creditTotal = round2(creditRows.reduce((sum, row) => sum + row.balance, 0));
  const creditCustomers = new Set(creditRows.map((row) => row.customerId)).size;

  return {
    ...summary,
    // The gap between what the statements carry and what the invoices still
    // show is reported as a figure; the card used to subtract two numbers in
    // the browser, which is how two screens end up disagreeing.
    invoicesGap: round2(summary.openInvoicesTotal - summary.total),
    overdue30Customers,
    overdue30Amount: round2(overdue30Amount),
    overdue90Customers,
    creditTotal,
    creditCustomers,
  };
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
    // A company's picture includes the shared box: the money there is the
    // group's, and it is where the owner's cash usually sits. Filtering by
    // company dropped it, so «الجملة آلات» read 100,600 while 20,000 of the
    // group's cash sat in the box the company actually pays from.
    const treasuries = await prisma.treasury.findMany({
      where: {
        isActive: true,
        ...(companyId ? { OR: [{ companyId }, { companyId: null }] } : {}),
      },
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

    // A transfer between two of our own boxes is not money in or out: counting
    // both legs inflated both sides of the card. The cash report already leaves
    // transfers out (src/lib/reports.ts), so the card follows the same rule.
    // The company filter reads the voucher's own company, not its box's: a
    // voucher posted on the shared box still belongs to a company, and
    // filtering by treasury dropped it from that company's month.
    const movementWhere = (from: Date, to: Date) => ({
      status: "POSTED" as const,
      isDeleted: false,
      voucherType: { not: "TRANSFER" as const },
      transactionDate: { gte: from, lt: to },
      ...(companyId ? { companyId } : {}),
    });

    // Live movements only: a voucher and the reversal that cancels it are one
    // event, not two. Counting both made «صافي حركة النهاردة» read 12,348 in and
    // 12,348 out on a day whose money never moved, and it counted a receipt that
    // its invoice's delete had already reversed. The gross figure is kept, named
    // as gross, for whoever wants to see every row that touched the box.
    const [periodLive, todayLive] = await Promise.all([
      liveMovementSums(prisma as never, movementWhere(period.from, period.to)),
      liveMovementSums(prisma as never, movementWhere(todayStart, new Date(now.getTime() + 1))),
    ]);
    const periodMovement = periodLive;
    const todayMovement = todayLive;
    const sumFor = (live: typeof periodLive, direction: "IN" | "OUT") =>
      direction === "IN" ? live.in : live.out;
    const countFor = (live: typeof periodLive) => live.count;

    const [transfers, pendingIn, pendingOut] = await Promise.all([
      prisma.$queryRaw<{ count: number; amount: number }[]>`
        SELECT COUNT(DISTINCT "transferGroupId")::int AS "count",
               (COALESCE(SUM(amount), 0) / 2)::float8 AS "amount"
        FROM public."TreasuryTransaction"
        WHERE "voucherType" = 'TRANSFER'
          AND status = 'POSTED'
          AND "isDeleted" = false
          AND "transferGroupId" IS NOT NULL
          AND "transactionDate" >= ${period.from}
          AND "transactionDate" < ${period.to}
          AND (${companyId}::text IS NULL OR "companyId" = ${companyId}::text)
      `,
      prisma.settlement.aggregate({
        where: { status: "INITIAL", direction: "ADDITION", ...companyFilter },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      prisma.settlement.aggregate({
        where: { status: "INITIAL", direction: "SUBTRACTION", ...companyFilter },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);

    const cashTotal = round2(
      treasuries.reduce((sum, treasury) => sum + Number(treasury.currentBalance ?? 0), 0),
    );
    const cash = {
      total: cashTotal,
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
      // Every row, cancellations included — never labelled «صافي».
      gross: {
        in: periodLive.grossIn,
        out: periodLive.grossOut,
        todayIn: todayLive.grossIn,
        todayOut: todayLive.grossOut,
      },
      reversed: {
        in: periodLive.reversedIn,
        out: periodLive.reversedOut,
        todayIn: todayLive.reversedIn,
        todayOut: todayLive.reversedOut,
      },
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
      // Money that moved between our own boxes: reported on its own line so the
      // reader can see it without it inflating «داخل» and «خارج».
      transfers: {
        count: Number(transfers[0]?.count ?? 0),
        amount: round2(Number(transfers[0]?.amount ?? 0)),
      },
      // A settlement that is not verified yet is cash we may or may not have.
      pendingSettlements: {
        count: Number(pendingIn._count._all ?? 0) + Number(pendingOut._count._all ?? 0),
        amount: round2(
          Number(pendingIn._sum.amount ?? 0) - Number(pendingOut._sum.amount ?? 0),
        ),
      },
      // The shared box, shown apart from the companies' own boxes.
      sharedTotal: round2(
        treasuries
          .filter((treasury) => !treasury.companyId)
          .reduce((sum, treasury) => sum + Number(treasury.currentBalance ?? 0), 0),
      ),
    };

    // ── Each company's own box ─────────────────────────────────────────────
    // The question the owner asks at month end: the company earned, it moved the
    // cash out to the shared box, and the month's commitments still have to be
    // paid. Five grouped queries, no loop over companies.
    const [companyBalances, companyMovements, companyInvestors, companyPayroll, companyExpenses] =
      await Promise.all([
        prisma.treasury.groupBy({
          by: ["companyId"],
          where: { isActive: true, companyId: companyId ?? { not: null } },
          _sum: { currentBalance: true },
        }),
        prisma.$queryRaw<
          {
            companyId: string;
            incoming: number;
            outgoing: number;
            toShared: number;
            fromShared: number;
          }[]
        >`
          WITH shared_groups AS (
            SELECT DISTINCT x."transferGroupId" AS "groupId"
            FROM public."TreasuryTransaction" x
            JOIN public."Treasury" t ON t.id = x."treasuryId"
            WHERE x."transferGroupId" IS NOT NULL
              AND t."companyId" IS NULL
              AND x.status = 'POSTED'
              AND x."isDeleted" = false
          )
          SELECT x."companyId" AS "companyId",
                 COALESCE(SUM(CASE WHEN x.direction = 'IN' THEN x.amount ELSE 0 END), 0)::float8 AS "incoming",
                 COALESCE(SUM(CASE WHEN x.direction = 'OUT' THEN x.amount ELSE 0 END), 0)::float8 AS "outgoing",
                 COALESCE(SUM(
                   CASE WHEN x.direction = 'OUT' AND sg."groupId" IS NOT NULL THEN x.amount ELSE 0 END
                 ), 0)::float8 AS "toShared",
                 COALESCE(SUM(
                   CASE WHEN x.direction = 'IN' AND sg."groupId" IS NOT NULL THEN x.amount ELSE 0 END
                 ), 0)::float8 AS "fromShared"
          FROM public."TreasuryTransaction" x
          LEFT JOIN shared_groups sg ON sg."groupId" = x."transferGroupId"
          WHERE x.status = 'POSTED'
            AND x."isDeleted" = false
            AND x."companyId" IS NOT NULL
            AND x."transactionDate" >= ${period.from}
            AND x."transactionDate" < ${period.to}
            AND (${companyId}::text IS NULL OR x."companyId" = ${companyId}::text)
          GROUP BY 1
        `,
        prisma.investor.groupBy({
          by: ["companyId"],
          where: { isActive: true, ...companyFilter },
          _sum: { monthlyProfit: true },
        }),
        prisma.payrollRun.groupBy({
          by: ["companyId"],
          where: { createdAt: { gte: period.from, lt: period.to }, ...companyFilter },
          _sum: { totalNet: true },
        }),
        prisma.expense.groupBy({
          by: ["companyId"],
          where: { date: { gte: period.from, lt: period.to }, ...companyFilter },
          _sum: { amount: true },
        }),
      ]);

    // Named here rather than reusing the helper further down: this block runs
    // before that declaration, and a name read before it is assigned throws.
    const companyLabel = (id: string | null) => {
      if (!id) return null;
      const match = companies.find((company) => company.id === id);
      return match?.nameAr || match?.name || null;
    };

    const movementsByCompany = new Map(companyMovements.map((row) => [row.companyId, row]));
    const investorsByCompany = new Map(
      companyInvestors.map((row) => [row.companyId, Number(row._sum.monthlyProfit ?? 0)]),
    );
    const payrollByCompany = new Map(
      companyPayroll.map((row) => [row.companyId, Number(row._sum.totalNet ?? 0)]),
    );
    const expensesByCompany = new Map(
      companyExpenses.map((row) => [row.companyId, Number(row._sum.amount ?? 0)]),
    );

    const companyTreasury = companyBalances
      .filter((row): row is { companyId: string; _sum: { currentBalance: number | null } } =>
        Boolean(row.companyId),
      )
      .map((row) => {
        const movement = movementsByCompany.get(row.companyId);
        const closing = round2(Number(row._sum.currentBalance ?? 0));
        const incoming = round2(Number(movement?.incoming ?? 0));
        const outgoing = round2(Number(movement?.outgoing ?? 0));
        const toShared = round2(Number(movement?.toShared ?? 0));
        const fromShared = round2(Number(movement?.fromShared ?? 0));
        return {
          companyId: row.companyId,
          companyName: companyLabel(row.companyId),
          closing,
          incoming,
          outgoing,
          toShared,
          fromShared,
          // Opening is what the closing figure implies from this period's own
          // movements: the box has no dated snapshot to read instead.
          opening: round2(closing - incoming + outgoing),
          commitments: {
            investorProfit: round2(investorsByCompany.get(row.companyId) ?? 0),
            payroll: round2(payrollByCompany.get(row.companyId) ?? 0),
            expenses: round2(expensesByCompany.get(row.companyId) ?? 0),
          },
        };
      })
      .sort((a, b) => b.closing - a.closing);

    // ── Receivables, sales, stock, contracts ────────────────────────────────
    const [receivables, sales, previousSales, stock, activeContracts, expiredContracts, expiring30, expiring60, expiringList, machines, openRequests, negativeStockValue] =
      await Promise.all([
        show.receivables ? loadReceivables(companyId, now, companies) : Promise.resolve(null),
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
        ? prisma.investor.findMany({
            where: companyFilter,
            select: { investedAmount: true, isActive: true, monthlyProfit: true },
          })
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
                   COALESCE(SUM(i.quantity * COALESCE(i."unitCost", p."purchasePrice", 0)), 0)::float8 AS "cost"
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
        risk: 1,
        count: cash.negative.length,
        amount: Math.abs(cash.negativeTotal),
        href: "/treasury",
      });
    }
    if (show.stock && stock && stock.totals.negative > 0) {
      alerts.push({
        kind: "NEGATIVE_STOCK",
        severity: "HIGH",
        risk: 2,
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
          risk: 3,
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
        risk: 4,
        count: expiredContracts,
        href: "/contracts?filter=expired",
      });
    }
    if (show.contracts && expiring30 > 0) {
      alerts.push({
        kind: "CONTRACTS_EXPIRING",
        severity: "MEDIUM",
        risk: 5,
        count: expiring30,
        href: "/contracts?filter=expiring",
      });
    }
    if (show.stock && stock && stock.totals.low > 0) {
      alerts.push({
        kind: "LOW_STOCK",
        severity: "MEDIUM",
        risk: 6,
        count: stock.totals.low,
        href: "/inventory?filter=low",
      });
    }
    if (show.stock && stock && stock.totals.deadValue > 0) {
      alerts.push({
        kind: "DEAD_STOCK",
        severity: "MEDIUM",
        risk: 7,
        count: stock.totals.deadItems,
        amount: stock.totals.deadValue,
        href: "/inventory",
      });
    }
    if (openRequests > 0) {
      alerts.push({
        kind: "OPEN_REQUESTS",
        severity: "MEDIUM",
        risk: 8,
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

    // ── The strip at the top of the page ───────────────────────────────────
    // Every figure here is a number the reader acts on, so every one is built
    // here rather than in the browser: the client only formats what it is given.
    const [expensesAgg, payrollMonthAgg, driftRows] = await Promise.all([
      prisma.expense.aggregate({
        where: { date: { gte: period.from, lt: period.to }, ...companyFilter },
        _sum: { amount: true },
      }),
      prisma.payrollRun.aggregate({
        where: { createdAt: { gte: period.from, lt: period.to }, ...companyFilter },
        _sum: { totalNet: true },
      }),
      // A box whose stored balance disagrees with its own movements is a book
      // that needs a correction; the strip says how many, with the total gap.
      prisma.$queryRaw<{ count: number; amount: number }[]>`
        SELECT COUNT(*)::int AS "count", COALESCE(SUM(ABS("drift")), 0)::float8 AS "amount"
        FROM (
          SELECT t.id,
                 t."currentBalance" - (
                   t."openingBalance" + COALESCE(SUM(
                     CASE WHEN x.direction = 'IN' THEN x.amount
                          WHEN x.direction = 'OUT' THEN -x.amount ELSE 0 END
                   ), 0)
                 ) AS "drift"
          FROM public."Treasury" t
          LEFT JOIN public."TreasuryTransaction" x
            ON x."treasuryId" = t.id AND x.status = 'POSTED' AND x."isDeleted" = false
          WHERE t."isActive" = true
            AND (${companyId}::text IS NULL OR t."companyId" = ${companyId}::text OR t."companyId" IS NULL)
          GROUP BY t.id
        ) d
        WHERE ABS("drift") > 0.005
      `,
    ]);

    const monthExpenses = round2(Number(expensesAgg._sum.amount ?? 0));
    const monthPayroll = round2(Number(payrollMonthAgg._sum.totalNet ?? 0));
    const vatOutput = round2(Number(sales?.totals.vat ?? 0));
    const driftCount = Number(driftRows[0]?.count ?? 0);
    const driftAmount = round2(Number(driftRows[0]?.amount ?? 0));
    const negativeStockCount = Number(stock?.totals.negative ?? 0);

    const top = {
      cashAvailable: round2(cash.total - Math.abs(cash.pendingSettlements.amount)),
      cashTotal: cash.total,
      todayIn: cash.todayIn,
      todayOut: cash.todayOut,
      todayNet: round2(cash.todayIn - cash.todayOut),
      todayCount: cash.todayCount,
      receivableTotal: round2(receivables?.total ?? 0),
      receivableOverdue30: round2(receivables?.overdue30Amount ?? 0),
      receivableOverdue30Customers: Number(receivables?.overdue30Customers ?? 0),
      creditTotal: round2(receivables?.creditTotal ?? 0),
      payableTotal: show.purchases ? round2(Number(payableRows[0]?.payable ?? 0)) : 0,
      payableIsComplete: openingEntries > 0,
      payrollDue: round2(payrollNetDue),
      vatOutput,
      // Purchase invoices carry no tax field yet, so input VAT cannot be read.
      vatInput: null as number | null,
      monthRevenue: round2(Number(sales?.totals.revenue ?? 0)),
      monthCost: round2(Number(sales?.totals.cost ?? 0)),
      monthExpenses,
      monthPayroll,
      monthProfit: round2(
        Number(sales?.totals.margin ?? 0) - monthExpenses - monthPayroll,
      ),
      discrepancies: {
        count: driftCount + (cash.pendingSettlements.count > 0 ? 1 : 0) + (negativeStockCount > 0 ? 1 : 0),
        amount: round2(driftAmount + Math.abs(cash.pendingSettlements.amount) + Math.abs(Number(stock?.totals.negativeValue ?? 0))),
        treasuryDrift: { count: driftCount, amount: driftAmount },
        pendingSettlements: cash.pendingSettlements,
        negativeStock: { count: negativeStockCount, amount: Math.abs(Number(stock?.totals.negativeValue ?? 0)) },
      },
    };

    // ── Where the cash came from, and what it went on ──────────────────────
    // One grouped query per direction; the browser gets named buckets, not a
    // list of voucher types to add up.
    const [flowRows, supplierAgeing] = await Promise.all([
      prisma.treasuryTransaction.groupBy({
        by: ["direction", "partyType"],
        where: {
          status: "POSTED",
          isDeleted: false,
          voucherType: { not: "TRANSFER" },
          transactionDate: { gte: period.from, lt: period.to },
          ...(companyId ? { companyId } : {}),
        },
        _sum: { amount: true },
      }),
      // What we owe, by the age of the purchase order that created it. The
      // supplier balance is the order's own figure (total less what was paid);
      // transport is paid by the company and never sits in the supplier balance.
      prisma.$queryRaw<{ bucket: string; amount: number; suppliers: number }[]>`
        WITH open_orders AS (
          SELECT p."supplierId" AS "supplierId",
                 (p.total - p."paidAmount")::float8 AS "outstanding",
                 CASE
                   WHEN now() - p."orderDate" <= interval '30 days' THEN '0-30'
                   WHEN now() - p."orderDate" <= interval '60 days' THEN '31-60'
                   WHEN now() - p."orderDate" <= interval '90 days' THEN '61-90'
                   ELSE '90+'
                 END AS "bucket"
          FROM public."PurchaseOrder" p
          WHERE p.status NOT IN ('DRAFT', 'CANCELLED')
            AND (p.total - p."paidAmount") > 0.01
            AND (${companyId}::text IS NULL OR p."companyId" = ${companyId}::text)
        )
        SELECT "bucket" AS "bucket",
               COALESCE(SUM("outstanding"), 0)::float8 AS "amount",
               COUNT(DISTINCT "supplierId")::int AS "suppliers"
        FROM open_orders
        GROUP BY 1
      `,
    ]);

    const flowBucket = (direction: "IN" | "OUT") => {
      const rows = flowRows
        .filter((row) => row.direction === direction)
        .map((row) => ({ key: row.partyType as string, amount: round2(Number(row._sum.amount ?? 0)) }))
        .filter((row) => row.amount !== 0)
        .sort((a, b) => b.amount - a.amount);
      const total = rows.reduce((sum, row) => sum + row.amount, 0);
      // The share is part of the figure, not a division the browser performs.
      return rows.map((row) => ({
        ...row,
        pct: total > 0 ? round2((row.amount / total) * 100) : 0,
      }));
    };

    const flow = { in: flowBucket("IN"), out: flowBucket("OUT") };

    const AGE_ORDER = ["0-30", "31-60", "61-90", "90+"] as const;
    const ageingTotal = supplierAgeing.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
    const payableAgeing = AGE_ORDER.map((key) => {
      const row = supplierAgeing.find((entry) => entry.bucket === key);
      const amount = round2(Number(row?.amount ?? 0));
      return {
        key,
        amount,
        suppliers: Number(row?.suppliers ?? 0),
        pct: ageingTotal > 0 ? round2((amount / ageingTotal) * 100) : 0,
      };
    });

    const vat = {
      // Output tax the invoices charged. Input tax needs a tax field on the
      // purchase invoice, which the schema does not have yet: reported as
      // unknown rather than as zero, because zero would read as "nothing due".
      output: vatOutput,
      input: null as number | null,
      due: vatOutput,
    };

    const payload = {
      role: userRole,
      view: "MANAGEMENT" as const,
      top,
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
      companyTreasury: show.cash ? companyTreasury : null,
      flow: show.cash ? flow : null,
      vat: show.sales ? vat : null,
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
            // The ledger balance is always reported; `openingPosted` tells the
            // reader whether the opening supplier balances are in the book. A
            // hidden figure was worse than a labelled one: the screen showed a
            // warning where the money should be.
            payable: round2(Number(payableRows[0]?.payable ?? 0)),
            purchases: round2(
              Number(purchaseTotals?._sum.total ?? 0) + Number(purchaseTotals?._sum.shippingCost ?? 0),
            ),
            ageing: payableAgeing,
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
            // The monthly entitlement the investor statement accrues for every
            // active month (src/lib/investor-statement.ts). The card showed the
            // capital and the recorded distributions and left this out, which is
            // the one number the owner asks for every month.
            monthlyAccrual: round2(
              investorRows
                .filter((row) => row.isActive)
                .reduce((sum, row) => sum + Number(row.monthlyProfit ?? 0), 0),
            ),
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
