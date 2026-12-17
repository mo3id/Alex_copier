import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewPage } from "@/lib/permissions-server";
import { stockLevel } from "@/lib/stock-level";
import { startOfEgyptDay, startOfEgyptMonth } from "@/lib/datetime";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

// Upper bound used only to limit the DB read; the per-item minimum decides.
const LOW_STOCK_THRESHOLD_MAX = 1_000_000;
import {
  OPEN_REQUEST_STATUSES,
  buildAlerts,
  buildCompanyPerformance,
  buildEngineerWorkload,
  buildExpiringContracts,
  computeConfirmedCollections,
  expiringContractWhere,
  machinesInService,
  toRecentRequestViews,
  type CompanyFinanceRaw,
  type MachineStatusCounts,
} from "@/lib/dashboard";

async function GET__raw() {
  try {
    const user = await requirePageAccess("dashboard");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }

    const userRole = (user as { role?: string }).role ?? "";
    const now = new Date();
    const monthStart = startOfEgyptMonth(now);
    const todayStart = startOfEgyptDay(now);
    const openStatuses = [...OPEN_REQUEST_STATUSES];
    const expiryLimit = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    // A company-scoped user only sees their company; a group-level user sees all.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const companyFilter = scopeCompanyId ? { companyId: scopeCompanyId } : {};

    const engineer = userRole === "ENGINEER"
      ? await prisma.engineer.findUnique({
          where: { userId: user.id },
          select: { id: true, name: true },
        })
      : null;
    // Must be `userRole === "ENGINEER"` alone, not `&& engineer`: an engineer
    // with no linked Engineer row used to fall through to the management branch
    // below and receive every company, contract and finance figure. Every query
    // in this branch filters on engineerId, so an unlinked engineer now gets
    // zeroes via the "__none__" sentinel instead of the whole ERP.
    if (userRole === "ENGINEER") {
      const engineerId = engineer?.id ?? "__none__";
      const [myOpenRequests, myUrgentRequests, myVisits, myAssignedOpen, myRecentRequests] = await Promise.all([
        prisma.serviceRequest.count({ where: { engineerId, status: { in: openStatuses } } }),
        prisma.serviceRequest.count({ where: { engineerId, status: { in: openStatuses }, priority: { in: ["URGENT", "EMERGENCY"] } } }),
        prisma.visit.count({ where: { engineerId, visitedAt: { gte: monthStart } } }),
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
        monthStart: monthStart.toISOString(),
        generatedAt: now.toISOString(),
        kpis: {
          openRequests: myOpenRequests,
          urgentRequests: myUrgentRequests,
          unassignedRequests: 0,
          visitsThisMonth: myVisits,
          activeContracts: 0,
          machinesInService: 0,
        },
        machineStatuses: {},
        companies: [],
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
          [{ id: engineer?.id ?? "__none__", name: engineer?.name ?? (user as { name?: string }).name ?? "—" }]
        ),
      };

      return NextResponse.json(payload);
    }

    const [
      companies,
      machineStatusGroups,
      activeContracts,
      serviceCounts,
      urgentRequests,
      unassignedRequests,
      monthVisits,
      recentRequests,
      engineerVisits,
      engineerAssigned,
      overdueInstallmentAggregate,
      expiringContracts,
      expiringCount,
      expiredContracts,
      lowStockItems,
      negativeStockItems,
    ] = await Promise.all([
      prisma.company.findMany({
        where: scopeCompanyId ? { id: scopeCompanyId } : undefined,
        orderBy: { name: "asc" },
      }),
      prisma.machine.groupBy({
        by: ["currentStatus"],
        where: scopeCompanyId
          ? { OR: [{ product: { companyId: scopeCompanyId } }, { productId: null }] }
          : undefined,
        _count: { _all: true },
      }),
      // A contract that has not reached its start date is not active yet.
      prisma.contract.count({
        where: {
          status: "ACTIVE",
          startDate: { lte: now },
          ...companyFilter,
        },
      }),
      prisma.serviceRequest.count({ where: { status: { in: openStatuses }, ...companyFilter } }),
      prisma.serviceRequest.count({ where: { status: { in: openStatuses }, priority: { in: ["URGENT", "EMERGENCY"] }, ...companyFilter } }),
      prisma.serviceRequest.count({ where: { status: { in: openStatuses }, engineerId: null, ...companyFilter } }),
      prisma.visit.count({
        where: {
          visitedAt: { gte: monthStart },
          ...(scopeCompanyId ? { serviceRequest: { companyId: scopeCompanyId } } : {}),
        },
      }),
      prisma.serviceRequest.findMany({
        where: { status: { in: openStatuses }, ...companyFilter },
        orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
        take: 6,
        select: {
          id: true, requestNumber: true, description: true, priority: true, status: true, createdAt: true,
          customer: { select: { name: true } },
          machine: { select: { serialNumber: true } },
          engineer: { select: { name: true } },
        },
      }),
      prisma.visit.groupBy({
        by: ["engineerId"],
        where: {
          visitedAt: { gte: monthStart },
          ...(scopeCompanyId ? { serviceRequest: { companyId: scopeCompanyId } } : {}),
        },
        _count: { _all: true },
        orderBy: { _count: { engineerId: "desc" } },
      }),
      prisma.serviceRequest.groupBy({
        by: ["engineerId"],
        where: { status: { in: openStatuses }, engineerId: { not: null }, ...companyFilter },
        _count: { _all: true },
      }),
      prisma.installment.aggregate({
        where: {
          dueDate: { lt: now },
          status: { not: "PAID" },
          ...(scopeCompanyId ? { salesOrder: { companyId: scopeCompanyId } } : {}),
        },
        _count: { _all: true },
        _sum: { amount: true },
      }),
      prisma.contract.findMany({
        // The window is part of the query: expired-but-ACTIVE contracts must not
        // fill the first 10 rows and hide what is actually expiring soon.
        where: {
          ...expiringContractWhere(now),
          ...companyFilter,
        },
        orderBy: { endDate: "asc" },
        take: 10,
        select: { id: true, contractNumber: true, endDate: true, customer: { select: { name: true } } },
      }),
      prisma.contract.count({
        where: {
          ...expiringContractWhere(now),
          ...companyFilter,
        },
      }),
      prisma.contract.count({
        where: {
          status: "ACTIVE",
          endDate: { lt: todayStart },
          ...companyFilter,
        },
      }),
      // Low = above zero and at or below the item's own minimum (default 5).
      // Zero and negative balances have their own states and alerts.
      prisma.warehouseInventory
        .findMany({
          where: {
            quantity: { gt: 0, lte: LOW_STOCK_THRESHOLD_MAX },
            product: { isActive: true },
            ...(scopeCompanyId ? { warehouse: { companyId: scopeCompanyId } } : {}),
          },
          select: { quantity: true, product: { select: { minStock: true } } },
        })
        .then((rows) => rows.filter((row) => stockLevel(row.quantity, row.product.minStock) === "low").length),
      // No product filter: a machine in deficit matters just as much as a toner,
      // and the alert is about the balance, not the item type.
      prisma.warehouseInventory.count({
        where: {
          quantity: { lt: 0 },
          ...(scopeCompanyId ? { warehouse: { companyId: scopeCompanyId } } : {}),
        },
      }),
    ]);

    const machineStatuses: MachineStatusCounts = Object.fromEntries(
      machineStatusGroups.map((group) => [group.currentStatus, group._count._all])
    );

    const engineerIds = new Set<string>([
      ...engineerVisits.map((item) => item.engineerId),
      ...engineerAssigned.filter((item) => item.engineerId !== null).map((item) => item.engineerId as string),
    ]);
    const engineers = engineerIds.size
      ? await prisma.engineer.findMany({ where: { id: { in: [...engineerIds] } }, select: { id: true, name: true } })
      : [];

    const financeByCompany: Record<string, CompanyFinanceRaw> = {};
    await Promise.all(
      companies.map(async (company) => {
        const [sales, purchases, expenses, collectionTxs, openRequests, icSold, icBought, approvedReturns] = await Promise.all([
          prisma.salesOrder.aggregate({ where: { companyId: company.id, orderDate: { gte: monthStart }, status: { notIn: ["DRAFT", "CANCELLED"] } }, _sum: { total: true, tradeInTotal: true } }),
          prisma.purchaseOrder.aggregate({ where: { companyId: company.id, orderDate: { gte: monthStart }, status: { notIn: ["DRAFT", "CANCELLED"] } }, _sum: { total: true, shippingCost: true } }),
          prisma.expense.aggregate({ where: { companyId: company.id, date: { gte: monthStart } }, _sum: { amount: true } }),
          prisma.treasuryTransaction.findMany({
            where: {
              companyId: company.id,
              direction: "IN",
              voucherType: "RECEIPT",
              status: "POSTED",
              isDeleted: false,
              reversedTransactionId: null,
              transactionDate: { gte: monthStart },
            },
            select: {
              id: true, direction: true, voucherType: true, status: true, amount: true, partyType: true,
              customerPaymentId: true, contractId: true, reversedTransactionId: true, isDeleted: true,
            },
          }),
          prisma.serviceRequest.count({ where: { companyId: company.id, status: { in: openStatuses } } }),
          // Internal sales: the source company sells to the destination, which books it as a purchase.
          prisma.interCompanyInvoice.aggregate({ where: { fromCompanyId: company.id, invoiceDate: { gte: monthStart } }, _sum: { total: true } }),
          prisma.interCompanyInvoice.aggregate({ where: { toCompanyId: company.id, invoiceDate: { gte: monthStart } }, _sum: { total: true } }),
          // Approved returns in the month. The dashboard used to be built from
          // sales and purchases only, so a returned invoice kept counting as
          // revenue.
          prisma.returnTransaction.aggregate({
            where: {
              companyId: company.id,
              type: "SALE_RETURN",
              status: { in: ["APPROVED", "COMPLETED"] },
              createdAt: { gte: monthStart },
            },
            _sum: { total: true },
          }),
        ]);
        // Only reversal vouchers of this month's receipts matter. The old query
        // read every reversal in the company, which grows without bound.
        const reversedIds = collectionTxs.length
          ? (
              await prisma.treasuryTransaction.findMany({
                where: {
                  reversedTransactionId: { in: collectionTxs.map((tx) => tx.id) },
                  isDeleted: false,
                  status: "POSTED",
                },
                select: { reversedTransactionId: true },
              })
            )
              .map((r) => r.reversedTransactionId)
              .filter((id): id is string => Boolean(id))
          : [];
        financeByCompany[company.id] = {
          sales: { _sum: { total: (sales._sum.total ?? 0) + (icSold._sum.total ?? 0), tradeInTotal: sales._sum.tradeInTotal ?? 0 } },
          purchases: { _sum: { total: (purchases._sum.total ?? 0) + (purchases._sum.shippingCost ?? 0) + (icBought._sum.total ?? 0) } },
          expenses,
          collections: computeConfirmedCollections(collectionTxs, reversedIds),
          openRequests,
          returns: approvedReturns._sum.total ?? 0,
        };
      })
    );

    const perms = (user as { permissions?: Parameters<typeof canViewPage>[0] }).permissions;
    // Without a resolved permission set (never the case in production) fail open
    // only for the page the caller already passed: dashboard.
    const canView = (page: Parameters<typeof canViewPage>[1]) => (perms ? canViewPage(perms, page) : true);
    const showCompanyPerformance = canView("companies");
    // The management dashboard is built out of other pages: stock alerts belong
    // to whoever may open inventory, the engineer workload to whoever may open
    // engineers, and the finance cards to whoever may open a finance page.
    // Rendering them for a self-service or sales role turned the dashboard into
    // an admin screen for an account that cannot open any of it — and every
    // alert link led to "غير مصرح".
    const showStockAlerts = canView("inventory");
    const showEngineerWorkload = canView("engineers");
    const managementView =
      showCompanyPerformance || canView("finance") || canView("treasury") || canView("purchases") || canView("suppliers");

    const companyPerformance = showCompanyPerformance ? buildCompanyPerformance(companies, financeByCompany) : [];
    const returnsTotal = Object.values(financeByCompany).reduce((sum, f) => sum + (f?.returns ?? 0), 0);
    const netSalesTotal = Math.max(
      0,
      Object.values(financeByCompany).reduce(
        (sum, f) =>
          sum +
          Math.max(0, (f?.sales._sum.total ?? 0) - (f?.sales._sum.tradeInTotal ?? 0) - (f?.returns ?? 0)),
        0,
      ),
    );

    const payload = {
      role: userRole,
      // `view` follows the role's permissions, not the account type. A sales
      // employee and a self-service employee both get the service view.
      view: managementView ? ("MANAGEMENT" as const) : ("SERVICE" as const),
      showStockAlerts,
      showEngineerWorkload,
      monthStart: monthStart.toISOString(),
      generatedAt: now.toISOString(),
      kpis: {
        openRequests: serviceCounts,
        urgentRequests,
        unassignedRequests,
        visitsThisMonth: monthVisits,
        activeContracts,
        machinesInService: machinesInService(machineStatuses),
        returnsTotal,
        netSalesTotal,
      },
      machineStatuses,
      // T3: company revenue is only for roles that may open the companies page.
      showCompanyPerformance,
      companies: companyPerformance,
      alerts: buildAlerts({
        urgentRequests,
        unassignedRequests,
        overdueInstallments: {
          count: overdueInstallmentAggregate._count._all,
          totalAmount: overdueInstallmentAggregate._sum.amount ?? 0,
        },
        expiringContracts: buildExpiringContracts(expiringContracts, now),
        expiringCount,
        expiredContracts,
        lowStockItems: showStockAlerts ? lowStockItems : 0,
        negativeStockItems: showStockAlerts ? negativeStockItems : 0,
      }),
      recentRequests: toRecentRequestViews(recentRequests),
      engineerWorkload: showEngineerWorkload
        ? buildEngineerWorkload(
            engineerVisits,
            engineerAssigned.filter((item): item is { engineerId: string; _count: { _all: number } } => item.engineerId !== null),
            engineers
          )
        : [],
    };

    return NextResponse.json(payload);
  } catch (error) {
    console.error("[dashboard]", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
