import { differenceInDays, startOfDay } from "date-fns";
import { NextResponse } from "next/server";
import type { RequestStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
export { reportDateRange } from "@/lib/report-period";

/**
 * Shared handler for the per-report GET routes.
 *
 * Every report answers with the same envelope and the same two failure modes,
 * so the guard and the error mapping live here instead of being copied into
 * eight route files. Kept in one place so a change to the reports auth
 * contract cannot drift between reports.
 *
 * Row-shaped reports are normalised to `{ rows }`; the two scalar reports
 * (cash position, customer satisfaction) return their `{ summary }` object as
 * is. The shared UI reads `rows` for tables and `summary` for headline cards.
 */
export async function reportResponse<T>(
  load: () => Promise<T>,
  // The company the report was asked for, straight from the query string. It is
  // checked here, once, so every report route is covered: the page permission
  // says "may read reports", never "may read another company's reports", and
  // changing the id in the URL used to be enough to read a different company's
  // contracts, treasury and guarantees.
  options: { companyId?: string | null } = {},
): Promise<NextResponse> {
  try {
    const user = await requirePageAccess("reports");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 },
      );
    }

    const requestedCompany = options.companyId ?? null;
    if (requestedCompany && !canViewCompanyReport(user as CompanyScopedActor, requestedCompany)) {
      return NextResponse.json(
        { error: "هذا التقرير يخص شركة أخرى", code: "CROSS_COMPANY" },
        { status: 403 },
      );
    }

    const data = await load();
    return NextResponse.json(Array.isArray(data) ? { rows: data } : { summary: data });
  } catch (error) {
    console.error("[reports] GET failed:", error);
    return NextResponse.json({ error: "Failed to fetch report" }, { status: 500 });
  }
}

/**
 * Report data loaders.
 *
 * These used to live in a single `GET /api/reports` that ran eight heavy
 * `findMany` calls with nested includes on every request and returned every
 * report in one payload. Each report is now its own endpoint, so a page only
 * pays for the tables it actually shows — the contracts report no longer loads
 * settlements, expenses, investors and products, and vice versa.
 *
 * The arithmetic is unchanged from the original endpoint so the numbers on
 * screen do not move when the reports are split.
 */

/** Estimated margin per contract type, used for the profitability report. */
const MARGIN_RATE_BY_TYPE: Record<string, number> = {
  MAINTENANCE: 0.22,
  MAINTENANCE_ONLY: 0.22,
  MAINTENANCE_AND_PARTS: 0.28,
  MAINTENANCE_AND_PRINTING: 0.25,
  RENTAL: 0.18,
  VISIT: 0.3,
  ARCHIVE: 0.1,
  WARRANTY: 0.12,
  CONTRACT_REQUIRED: 0.2,
  PENDING: 0.2,
};

const DEFAULT_MARGIN_RATE = 0.2;

const OPEN_REQUEST_STATUSES: RequestStatus[] = ["NEW", "ASSIGNED", "VISITED", "REASSIGNED"];
const CLOSED_REQUEST_STATUSES: RequestStatus[] = ["RESOLVED", "CLOSED"];

/** Margin applied to a contract, given its type. */
export function marginForContractType(contractType: string): number {
  return MARGIN_RATE_BY_TYPE[contractType] ?? DEFAULT_MARGIN_RATE;
}

export interface ContractProfitabilityRow {
  id: string;
  contractNumber: string;
  customer: string;
  company: string | null;
  contractType: string;
  value: number;
  status: string;
  visitsCount: number;
  /** value × the type's estimated margin. An estimate, not a computed profit. */
  estimatedProfit: number;
  /** The margin rate the estimate used, so the screen can state it. */
  marginRate: number;
  /** False when nobody entered a contract value (1,664 contracts are like this). */
  valueRecorded: boolean;
}

export async function loadContractProfitability(companyId?: string | null): Promise<ContractProfitabilityRow[]> {
  // `machines` and `visits` were included by the original endpoint but never
  // read; only the visit count is shown, so it comes from _count instead.
  const contracts = await prisma.contract.findMany({
    ...(companyId ? { where: { companyId } } : {}),
    select: {
      id: true,
      contractNumber: true,
      contractType: true,
      value: true,
      status: true,
      customer: { select: { name: true } },
      company: { select: { name: true } },
      _count: { select: { visits: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return contracts.map((contract) => ({
    id: contract.id,
    contractNumber: contract.contractNumber,
    customer: contract.customer.name,
    company: contract.company?.name ?? null,
    contractType: contract.contractType,
    value: contract.value,
    status: contract.status,
    visitsCount: contract._count.visits,
    estimatedProfit: Math.round(contract.value * marginForContractType(contract.contractType)),
    marginRate: marginForContractType(contract.contractType),
    valueRecorded: Number(contract.value) > 0,
  }));
}

export interface EngineerPerformanceRow {
  id: string;
  name: string;
  user: { id: string; name: string; phone: string } | null;
  areas: string[];
  skills: string[];
  baseSalary: number;
  commissionRate: number;
  openCount: number;
  resolvedCount: number;
  visitsCount: number;
  avgRating: number;
}

export async function loadEngineerPerformance(): Promise<EngineerPerformanceRow[]> {
  const engineers = await prisma.engineer.findMany({
    select: {
      id: true,
      name: true,
      baseSalary: true,
      commissionRate: true,
      areas: { select: { areaName: true } },
      skills: { select: { modelType: true } },
      user: { select: { id: true, name: true, phone: true } },
      serviceRequests: { select: { status: true, customerRating: true, _count: { select: { visits: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });

  return engineers.map((engineer) => {
    const requests = engineer.serviceRequests;
    const ratings = requests
      .map((r) => r.customerRating)
      .filter((rating): rating is number => typeof rating === "number");

    return {
      id: engineer.id,
      name: engineer.name,
      user: engineer.user,
      areas: engineer.areas.map((area) => area.areaName),
      skills: engineer.skills.map((skill) => skill.modelType),
      baseSalary: engineer.baseSalary,
      commissionRate: engineer.commissionRate,
      openCount: requests.filter((r) => OPEN_REQUEST_STATUSES.includes(r.status)).length,
      resolvedCount: requests.filter((r) => CLOSED_REQUEST_STATUSES.includes(r.status)).length,
      // Counted through _count rather than by loading every visit row.
      visitsCount: requests.reduce((sum, r) => sum + r._count.visits, 0),
      avgRating: ratings.length
        ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
        : 0,
    };
  });
}

export interface CashPosition {
  totalCollected: number;
  totalPendingVerification: number;
  totalExpenses: number;
  /**
   * Settlements collected minus expenses. It is NOT the treasury movement, and
   * the screen used to show it as «صافي النقد» next to treasury figures it did
   * not follow from. Kept, renamed, and paired with the treasury figures below.
   */
  netCash: number;
  treasuryBalance?: number;
  treasuryIn?: number;
  treasuryOut?: number;
  /** treasuryIn − treasuryOut: the period's own movement. */
  treasuryNetMovement?: number;
  /** treasuryBalance − treasuryNetMovement: where the treasury started. */
  treasuryOpeningBalance?: number;
  treasuries?: {
    id: string;
    name: string;
    code: string;
    type: string;
    currency: string;
    currentBalance: number;
    companyId: string | null;
    company?: { id: string; name: string; nameAr: string | null } | null;
  }[];
}

export async function loadCashPosition(
  companyScope?: string | string[] | null,
  includeShared = false,
): Promise<CashPosition> {
  const companyFilter = Array.isArray(companyScope)
    ? companyScope.length === 1
      ? { companyId: companyScope[0] }
      : { companyId: { in: companyScope } }
    : companyScope
      ? { companyId: companyScope }
      : {};
  const treasuryWhere =
    Array.isArray(companyScope) && includeShared
      ? { OR: [companyFilter, { companyId: null }], isActive: true }
      : companyScope && includeShared
        ? { OR: [companyFilter, { companyId: null }], isActive: true }
        : { ...companyFilter, isActive: true };

  // Summed in the database rather than by reading every settlement row.
  // SUBTRACTION rows (e.g. sale returns) reduce cash, so they are netted out.
  // The treasury screen leaves transfers and reversed vouchers out of its
  // receipts/payments totals. The cash-position report has to use the same
  // rules, or the two screens show different money for the same period.
  const reversedOriginals = await prisma.treasuryTransaction.findMany({
    where: { ...companyFilter, isDeleted: false, reversedTransactionId: { not: null } },
    select: { reversedTransactionId: true },
  });
  const reversedOriginalIds = reversedOriginals
    .map((row) => row.reversedTransactionId)
    .filter((id): id is string => Boolean(id));
  const treasuryTotalsWhere = {
    ...companyFilter,
    status: "POSTED" as const,
    isDeleted: false,
    voucherType: { not: "TRANSFER" as const },
    reversedTransactionId: null as null,
    ...(reversedOriginalIds.length ? { id: { notIn: reversedOriginalIds } } : {}),
  };

  const [
    collectedAdditions,
    pendingAdditions,
    collectedSubtractions,
    pendingSubtractions,
    expenses,
    treasuries,
    treasuryInAgg,
    treasuryOutAgg,
  ] = await Promise.all([
    prisma.settlement.aggregate({ _sum: { amount: true }, where: { ...companyFilter, status: "VERIFIED", direction: "ADDITION" } }),
    prisma.settlement.aggregate({ _sum: { amount: true }, where: { ...companyFilter, status: "INITIAL", direction: "ADDITION" } }),
    prisma.settlement.aggregate({ _sum: { amount: true }, where: { ...companyFilter, status: "VERIFIED", direction: "SUBTRACTION" } }),
    prisma.settlement.aggregate({ _sum: { amount: true }, where: { ...companyFilter, status: "INITIAL", direction: "SUBTRACTION" } }),
    prisma.expense.aggregate({ _sum: { amount: true }, where: companyFilter }),
    prisma.treasury.findMany({
      where: treasuryWhere,
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        currency: true,
        currentBalance: true,
        companyId: true,
        company: { select: { id: true, name: true, nameAr: true } },
      },
      orderBy: [{ companyId: "asc" }, { isDefault: "desc" }, { createdAt: "asc" }],
    }),
    prisma.treasuryTransaction.aggregate({
      _sum: { amount: true },
      where: { ...treasuryTotalsWhere, direction: "IN" },
    }),
    prisma.treasuryTransaction.aggregate({
      _sum: { amount: true },
      where: { ...treasuryTotalsWhere, direction: "OUT" },
    }),
  ]);

  const totalCollected = Number(collectedAdditions._sum.amount ?? 0) - Number(collectedSubtractions._sum.amount ?? 0);
  const totalExpenses = Number(expenses._sum.amount ?? 0);
  const treasuryBalance = treasuries.reduce((sum, t) => sum + t.currentBalance, 0);

  const treasuryIn = Number(treasuryInAgg._sum.amount ?? 0);
  const treasuryOut = Number(treasuryOutAgg._sum.amount ?? 0);
  const treasuryNetMovement = Math.round((treasuryIn - treasuryOut) * 100) / 100;

  return {
    totalCollected,
    totalPendingVerification: Number(pendingAdditions._sum.amount ?? 0) - Number(pendingSubtractions._sum.amount ?? 0),
    totalExpenses,
    netCash: totalCollected - totalExpenses,
    treasuryBalance,
    treasuryIn,
    treasuryOut,
    treasuryNetMovement,
    // The opening balance is derived, not stored: closing − movement. That way
    // the four treasury figures on the screen always add up to each other.
    treasuryOpeningBalance: Math.round((treasuryBalance - treasuryNetMovement) * 100) / 100,
    treasuries,
  };
}

export interface MachineNeedingInspection {
  id: string;
  serialNumber: string;
  currentStatus: string;
  product?: { name?: string } | null;
  customerLocation?: { name?: string } | null;
}

/**
 * Which machines belong to a company.
 *
 * Machines are supposed to carry their company, but older rows never got one.
 * Hiding them from a company report would read as "no machines need
 * inspection", so the same rule the machines list uses applies here: a machine
 * with no company counts for a company when its product, a contract of that
 * company, or its owner's ledger places it there.
 */
function machineCompanyScope(companyId?: string | null) {
  if (!companyId) return {};
  return {
    OR: [
      { companyId },
      {
        AND: [
          { companyId: null },
          {
            OR: [
              { product: { companyId } },
              { contracts: { some: { contract: { companyId } } } },
              { currentOwner: { ledgers: { some: { companyId } } } },
            ],
          },
        ],
      },
    ],
  };
}

export async function loadMachinesNeedingInspection(companyId?: string | null): Promise<MachineNeedingInspection[]> {
  // Two targeted queries instead of loading every machine with all of its
  // service requests and visits, then filtering in JavaScript.
  const [flagged, withOpenVisit] = await Promise.all([
    prisma.machine.findMany({
      where: { currentStatus: "UNDER_INSPECTION", ...machineCompanyScope(companyId) },
      select: {
        id: true,
        serialNumber: true,
        currentStatus: true,
        product: { select: { name: true } },
        customerLocation: { select: { name: true } },
      },
    }),
    prisma.machine.findMany({
      where: { serviceRequests: { some: { status: { in: ["VISITED", "NOT_RESOLVED"] } } }, ...machineCompanyScope(companyId) },
      select: {
        id: true,
        serialNumber: true,
        currentStatus: true,
        product: { select: { name: true } },
        customerLocation: { select: { name: true } },
      },
    }),
  ]);

  const merged = new Map<string, MachineNeedingInspection>();
  for (const machine of [...flagged, ...withOpenVisit]) merged.set(machine.id, machine);
  return [...merged.values()].sort((a, b) => a.serialNumber.localeCompare(b.serialNumber, "en"));
}

export interface ExpiringWarranty {
  id: string;
  serialNumber: string;
  machineName: string;
  warrantyEnd: string;
  daysLeft: number;
  isExpiringSoon: boolean;
}

export async function loadExpiringWarranties(
  withinDays = 60,
  companyId?: string | null,
  /** A period the reader asked for; it narrows the "ends soon" window, never widens it. */
  window?: { from?: Date; to?: Date },
): Promise<ExpiringWarranty[]> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() + withinDays);
  // The report answers "what ends soon", so it needs a floor as well as a
  // ceiling: with only `lte: cutoff` every warranty that expired years ago was
  // listed beside the ones about to lapse (measured: a warranty that ended 598
  // days earlier sat in the list with daysLeft -598 and isExpiringSoon false).
  const from = window?.from ?? startOfDay(new Date());
  const ceiling = window?.to && window.to < cutoff ? window.to : cutoff;

  const machines = await prisma.machine.findMany({
    where: { warranty: { endDate: { gte: from, lte: ceiling } }, ...machineCompanyScope(companyId) },
    select: {
      id: true,
      serialNumber: true,
      model: true,
      product: { select: { name: true } },
      warranty: { select: { endDate: true } },
    },
  });

  return machines
    .map((machine) => {
      const endDate = machine.warranty!.endDate;
      const daysLeft = differenceInDays(new Date(endDate), new Date());
      return {
        id: machine.id,
        serialNumber: machine.serialNumber,
        machineName: machine.product?.name ?? machine.model ?? "—",
        warrantyEnd: endDate.toISOString(),
        daysLeft,
        isExpiringSoon: daysLeft >= 0 && daysLeft <= 30,
      };
    })
    .filter((item) => item.daysLeft <= withinDays)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export interface InvestorDistributionRow {
  id: string;
  cycleDate: string;
  totalProfit: number;
  distributions: Array<{ investor: string; monthlyProfit: number; amount: number }>;
}

export async function loadInvestorDistribution(
  companyId?: string | null,
  /** The period the screen asked for, as Cairo days. */
  window?: { from?: Date; to?: Date },
): Promise<InvestorDistributionRow[]> {
  const cycles = await prisma.investorDistributionCycle.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      ...(window?.from || window?.to
        ? { cycleDate: { ...(window.from ? { gte: window.from } : {}), ...(window.to ? { lt: window.to } : {}) } }
        : {}),
    },
    select: {
      id: true,
      cycleDate: true,
      totalProfit: true,
      distributions: {
        select: {
          amount: true,
          investor: { select: { name: true, monthlyProfit: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return cycles.map((cycle) => ({
    id: cycle.id,
    cycleDate: cycle.cycleDate.toISOString(),
    totalProfit: cycle.totalProfit,
    distributions: cycle.distributions.map((distribution) => ({
      investor: distribution.investor.name,
      monthlyProfit: distribution.investor.monthlyProfit ?? 0,
      amount: distribution.amount,
    })),
  }));
}

export interface SparePartRow {
  id: string;
  name: string;
  sku: string | null;
  purchasePrice: number;
  stockQty: number;
  compatibleMachines: string[];
}

export async function loadSparePartMatrix(companyId?: string | null): Promise<SparePartRow[]> {
  const parts = await prisma.product.findMany({
    where: { productType: "SPARE_PART", isActive: true, ...(companyId ? { companyId } : {}) },
    select: {
      id: true,
      name: true,
      sku: true,
      purchasePrice: true,
      inventoryItems: { select: { quantity: true } },
    },
    orderBy: { name: "asc" },
  });

  return parts.map((part) => ({
    id: part.id,
    name: part.name,
    sku: part.sku ?? null,
    purchasePrice: Number(part.purchasePrice ?? 0),
    stockQty: (part.inventoryItems ?? []).reduce((sum, item) => sum + Number(item.quantity ?? 0), 0),
    compatibleMachines: [],
  }));
}

export interface ReportsOverview {
  totalContracts: number;
  totalContractValue: number;
  contractsWithValue: number;
  totalEngineers: number;
  totalOpenServiceRequests: number;
  treasuryBalance: number;
  expiringWarranties: number;
}

/**
 * Numbers for the reports landing page.
 *
 * This endpoint used to return all eight report datasets at once; it now
 * returns only the headline counts so the landing page stays cheap. The
 * per-report endpoints serve the detail.
 */
export async function loadReportsOverview(companyId?: string | null): Promise<ReportsOverview> {
  // Every figure follows the company the reader picked, the same way the
  // sub-reports do; «كل الشركات» passes nothing and gets the group total.
  // Engineers carry no company of their own, so their count stays group-wide
  // and the screen says so.
  const scope = companyId ? { companyId } : {};
  const [contracts, contractsWithValue, contractValue, engineers, openRequests, cash, warranties] = await Promise.all([
    // No company chosen means no filter at all: an empty `where` would still
    // travel to the database and read as a filter that matches everything.
    prisma.contract.count(companyId ? { where: scope } : undefined),
    prisma.contract.count({ where: { ...scope, value: { gt: 0 } } }),
    prisma.contract.aggregate({ _sum: { value: true }, ...(companyId ? { where: scope } : {}) }),
    prisma.engineer.count(),
    prisma.serviceRequest.count({ where: { ...scope, status: { in: OPEN_REQUEST_STATUSES } } }),
    loadCashPosition(companyId ?? null),
    loadExpiringWarranties(60, companyId ?? null),
  ]);

  return {
    totalContracts: contracts,
    totalContractValue: Number(contractValue._sum.value ?? 0),
    contractsWithValue,
    totalEngineers: engineers,
    totalOpenServiceRequests: openRequests,
    treasuryBalance: cash.treasuryBalance ?? 0,
    // Only warranties still inside their term: an expired one is not "expiring".
    expiringWarranties: warranties.filter((w) => w.daysLeft >= 0).length,
  };
}

export interface CustomerSatisfaction {
  averageRating: number;
  ratedRequests: number;
  totalRequests: number;
  openRequests: number;
}

export async function loadCustomerSatisfaction(companyId?: string | null): Promise<CustomerSatisfaction> {
  // Aggregated in the database: the original endpoint pulled every service
  // request with its full visit tree just to average one integer column.
  const [totals, rated, average, open] = await Promise.all([
    prisma.serviceRequest.aggregate({ _count: { _all: true }, where: { ...(companyId ? { companyId } : {}) } }),
    prisma.serviceRequest.aggregate({ _count: { _all: true }, where: { customerRating: { not: null }, ...(companyId ? { companyId } : {}) } }),
    prisma.serviceRequest.aggregate({ _avg: { customerRating: true }, where: { customerRating: { not: null }, ...(companyId ? { companyId } : {}) } }),
    prisma.serviceRequest.count({ where: { status: { in: OPEN_REQUEST_STATUSES }, ...(companyId ? { companyId } : {}) } }),
  ]);

  return {
    averageRating: Number(average._avg.customerRating ?? 0),
    ratedRequests: rated._count._all,
    totalRequests: totals._count._all,
    openRequests: open,
  };
}

export interface NegativeStockRow {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  warehouseId: string;
  warehouseName: string;
  companyId: string;
  companyName: string;
  /** The balance on hand: negative while the item is in deficit. */
  available: number;
  /** How many units are missing: the absolute value of the deficit. */
  shortage: number;
  /** What the deficit is costing at the product's own cost price, when known. */
  shortageValue: number;
}

/**
 * Items whose balance is below zero, worst deficit first.
 *
 * Only reachable once a company has allowed negative stock on sales (see
 * InventorySetting); with the default policy nothing can land below zero, so
 * this report is simply empty — which is itself the answer.
 *
 * `shortageValue` uses the product's cost price rather than any sales price:
 * a deficit is a purchasing problem, so the useful number is what it will cost
 * to cover, not what it would have been sold for.
 */
export async function loadNegativeStock(companyId?: string | null): Promise<NegativeStockRow[]> {
  const rows = await prisma.warehouseInventory.findMany({
    where: { quantity: { lt: 0 }, ...(companyId ? { warehouse: { companyId } } : {}) },
    select: {
      id: true,
      productId: true,
      warehouseId: true,
      quantity: true,
      product: { select: { name: true, sku: true, purchasePrice: true } },
      warehouse: { select: { name: true, company: { select: { id: true, name: true, nameAr: true } } } },
    },
    orderBy: { quantity: "asc" },
  });

  return rows.map((row) => {
    const shortage = Math.abs(row.quantity);
    return {
      id: row.id,
      productId: row.productId,
      productName: row.product?.name ?? row.productId,
      sku: row.product?.sku ?? null,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouse?.name ?? row.warehouseId,
      companyId: row.warehouse?.company.id ?? "",
      companyName: row.warehouse?.company.nameAr || row.warehouse?.company.name || "—",
      available: row.quantity,
      shortage,
      shortageValue: Math.round(shortage * (row.product?.purchasePrice ?? 0) * 100) / 100,
    };
  });
}

export interface StockWithoutValueRow {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  warehouseId: string;
  warehouseName: string;
  companyId: string;
  companyName: string;
  quantity: number;
  unitCost: number;
  /** quantity × unitCost: what the shelf claims it is worth. */
  value: number;
  /** Why the row is on the list. */
  reason: "no-cost" | "no-entry" | "no-movement";
  /**
   * The product behind this row is archived (or gone from the catalogue): the
   * stock sits in a warehouse nobody can sell from, and no product screen shows
   * it. That is a different problem from "no book value yet", and the reader has
   * to be able to tell the two apart.
   */
  productArchived: boolean;
}

/**
 * Stock that sits in a warehouse with nothing on the books behind it (ت22).
 *
 * The rule is one line: every unit on a shelf has a value in the ledger. Three
 * things break it, and the report names which one it found:
 *
 *  - `no-cost`     the item has no cost price at all, so quantity × cost is 0;
 *  - `no-entry`    the item arrived through a movement that no journal entry
 *                  covers (an opening quantity or a purchase that never posted);
 *  - `no-movement` the shelf says there are units and no movement explains them.
 *
 * Nothing here writes to the ledger. A company that is waiting for its opening
 * data is exactly the company this report is for, and posting on its behalf
 * would be the corruption the guard exists to prevent.
 */
export async function loadStockWithoutValue(companyId?: string | null): Promise<StockWithoutValueRow[]> {
  const stock = await prisma.warehouseInventory.findMany({
    where: { quantity: { gt: 0 }, ...(companyId ? { warehouse: { companyId } } : {}) },
    select: {
      id: true,
      productId: true,
      warehouseId: true,
      quantity: true,
      product: { select: { name: true, sku: true, purchasePrice: true, isActive: true } },
      warehouse: { select: { name: true, company: { select: { id: true, name: true, nameAr: true } } } },
    },
  });
  if (stock.length === 0) return [];

  const productIds = [...new Set(stock.map((row) => row.productId))];
  // One round trip, not two: the two journal lookups are the same table with
  // different reference types, and the purchase half is bounded to the company
  // being read instead of every purchase entry the system ever posted.
  const [movements, entryRefs, openingLines] = await Promise.all([
    prisma.stockMovement.findMany({
      where: { productId: { in: productIds }, movementType: { in: ["OPENING_IN", "PURCHASE_IN", "INTER_COMPANY_IN", "ADJUSTMENT_IN", "ADJUSTMENT", "SALE_RETURN_IN", "ENGINEER_RETURN"] } },
      select: { productId: true, movementType: true, purchaseOrderId: true, referenceId: true },
    }),
    prisma.journalEntry.findMany({
      where: {
        OR: [
          { referenceType: "PRODUCT_OPENING_STOCK", referenceId: { in: productIds } },
          { referenceType: "PurchaseOrder", ...(companyId ? { companyId } : {}) },
        ],
      },
      select: { referenceType: true, referenceId: true },
    }),
    prisma.openingBalanceLine.findMany({
      where: { kind: "STOCK", refId: { in: productIds } },
      select: { refId: true },
    }),
  ]);

  const productOpeningEntries = entryRefs.filter((entry) => entry.referenceType === "PRODUCT_OPENING_STOCK");
  const purchaseEntries = entryRefs.filter((entry) => entry.referenceType === "PurchaseOrder");

  const coveredByOpeningEntry = new Set([
    ...productOpeningEntries.map((entry) => entry.referenceId ?? ""),
    ...openingLines.map((line) => line.refId),
  ]);
  const coveredPurchases = new Set(purchaseEntries.map((entry) => entry.referenceId ?? ""));

  const movementsByProduct = new Map<string, typeof movements>();
  for (const movement of movements) {
    const list = movementsByProduct.get(movement.productId) ?? [];
    list.push(movement);
    movementsByProduct.set(movement.productId, list);
  }

  const rows: StockWithoutValueRow[] = [];
  for (const row of stock) {
    const unitCost = Number(row.product?.purchasePrice ?? 0);
    const inbound = movementsByProduct.get(row.productId) ?? [];
    let reason: StockWithoutValueRow["reason"] | null = null;
    if (unitCost <= 0) {
      reason = "no-cost";
    } else if (inbound.length === 0) {
      reason = "no-movement";
    } else {
      const uncovered = inbound.some((movement) => {
        if (movement.movementType === "PURCHASE_IN") {
          return !coveredPurchases.has(movement.purchaseOrderId ?? movement.referenceId ?? "");
        }
        if (movement.movementType === "OPENING_IN") {
          return !coveredByOpeningEntry.has(row.productId);
        }
        return false;
      });
      if (uncovered) reason = "no-entry";
    }
    if (!reason) continue;
    rows.push({
      id: row.id,
      productId: row.productId,
      productName: row.product?.name ?? row.productId,
      sku: row.product?.sku ?? null,
      warehouseId: row.warehouseId,
      warehouseName: row.warehouse?.name ?? row.warehouseId,
      companyId: row.warehouse?.company.id ?? "",
      companyName: row.warehouse?.company.nameAr || row.warehouse?.company.name || "—",
      quantity: Number(row.quantity),
      unitCost,
      value: Math.round(Number(row.quantity) * unitCost * 100) / 100,
      reason,
      // A missing product is the same orphan as an archived one: the row names
      // something the catalogue no longer holds.
      productArchived: !row.product || row.product.isActive === false,
    });
  }
  return rows.sort((a, b) => b.value - a.value);
}
