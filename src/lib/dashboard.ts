export const OPEN_REQUEST_STATUSES = ["NEW", "ASSIGNED", "VISITED", "NOT_RESOLVED", "REASSIGNED"] as const;

export const CONTRACT_EXPIRY_WINDOW_DAYS = 30;

/**
 * Single source of truth for "contracts expiring within 30 days" shared across
 * the dashboard alert counter, the contracts page KPI card, and the `?filter=expiring` view.
 */
export function expiringContractWhere(now: Date) {
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const expiryLimit = new Date(todayStart.getTime() + CONTRACT_EXPIRY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  return {
    status: "ACTIVE" as const,
    startDate: { lte: now },
    endDate: { gte: todayStart, lte: expiryLimit },
  };
}

export interface CompanyRecord {
  id: string;
  name: string;
  nameAr?: string | null;
}

export interface SumAggregate {
  _sum: { total: number | null; tradeInTotal?: number | null };
}

export interface AmountAggregate {
  _sum: { amount: number | null };
}

export interface CompanyFinanceRaw {
  sales: SumAggregate;
  /** Approved returns for the month — they reduce sales, not just stock. */
  returns?: number;
  purchases: SumAggregate;
  expenses: AmountAggregate;
  /** Net confirmed customer collections (see computeConfirmedCollections). */
  collections: number;
  openRequests: number;
}

export interface CollectionTxRow {
  id: string;
  direction: string;
  voucherType: string;
  status: string;
  amount: number;
  partyType: string;
  customerPaymentId?: string | null;
  contractId?: string | null;
  reversedTransactionId?: string | null;
  isDeleted?: boolean;
}

const NON_CUSTOMER_PARTIES = new Set(["INVESTOR", "SETTLEMENT", "EMPLOYEE", "SUPPLIER", "EXPENSE", "ENGINEER", "WORKSHOP"]);
const CUSTOMER_PARTIES = new Set(["CUSTOMER", "MAINTENANCE_CONTRACT", "RENTAL"]);

/**
 * "Confirmed collections" = POSTED incoming RECEIPT vouchers that belong to a
 * customer (sales payment, contract payment or customer party), net of the ones
 * that were reversed. Investor capital, settlements, employee and supplier
 * receipts are not customer collections and are excluded.
 */
export function isCustomerCollection(tx: CollectionTxRow): boolean {
  if (tx.isDeleted) return false;
  if (tx.direction !== "IN" || tx.voucherType !== "RECEIPT" || tx.status !== "POSTED") return false;
  if (tx.reversedTransactionId) return false;
  if (NON_CUSTOMER_PARTIES.has(tx.partyType)) return false;
  return CUSTOMER_PARTIES.has(tx.partyType) || Boolean(tx.customerPaymentId) || Boolean(tx.contractId);
}

export function computeConfirmedCollections(txs: CollectionTxRow[], reversedIds: Iterable<string>): number {
  const reversed = new Set(reversedIds);
  return txs
    .filter((tx) => isCustomerCollection(tx) && !reversed.has(tx.id))
    .reduce((sum, tx) => sum + tx.amount, 0);
}

export interface CompanyPerformance {
  id: string;
  name: string;
  /** The Arabic name when the company has one; screens pick by interface language. */
  nameAr: string | null;
  sales: number;
  /** Approved returns inside the month, already subtracted from `sales`. */
  returns: number;
  purchases: number;
  expenses: number;
  collected: number;
  openRequests: number;
}

export function buildCompanyPerformance(
  companies: CompanyRecord[],
  financeByCompany: Record<string, CompanyFinanceRaw | undefined>
): CompanyPerformance[] {
  return companies.map((company) => {
    const finance = financeByCompany[company.id];
    return {
      id: company.id,
      name: company.nameAr || company.name,
      nameAr: company.nameAr ?? null,
      // Net of trade-in value and of approved returns, clamped at 0 so an
      // unlinked/orphan return never produces negative company sales on the KPI table.
      sales: Math.max(
        0,
        (finance?.sales._sum.total ?? 0) -
          (finance?.sales._sum.tradeInTotal ?? 0) -
          (finance?.returns ?? 0),
      ),
      returns: finance?.returns ?? 0,
      purchases: finance?.purchases._sum.total ?? 0,
      expenses: finance?.expenses._sum.amount ?? 0,
      collected: finance?.collections ?? 0,
      openRequests: finance?.openRequests ?? 0,
    };
  });
}

export type MachineStatusCounts = Record<string, number>;

export function machinesInService(statuses: MachineStatusCounts): number {
  return (statuses.UNDER_MAINTENANCE ?? 0) + (statuses.UNDER_INSPECTION ?? 0);
}

export interface EngineerRef {
  id: string;
  name: string;
}

interface EngineerCountGroup {
  engineerId: string;
  _count: { _all: number };
}

export interface EngineerWorkloadRow {
  engineerId: string;
  name: string;
  visitsThisMonth: number;
  openAssigned: number;
}

function countsByEngineer(groups: EngineerCountGroup[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const group of groups) {
    map.set(group.engineerId, group._count._all);
  }
  return map;
}

export function buildEngineerWorkload(
  engineerVisits: EngineerCountGroup[],
  engineerAssigned: EngineerCountGroup[],
  engineers: EngineerRef[]
): EngineerWorkloadRow[] {
  const visits = countsByEngineer(engineerVisits);
  const assigned = countsByEngineer(engineerAssigned);
  const names = new Map(engineers.map((engineer) => [engineer.id, engineer.name]));

  const ids = new Set<string>([...visits.keys(), ...assigned.keys()]);
  const rows = [...ids].map((id) => ({
    engineerId: id,
    name: names.get(id) ?? "—",
    visitsThisMonth: visits.get(id) ?? 0,
    openAssigned: assigned.get(id) ?? 0,
  }));

  rows.sort((a, b) =>
    b.openAssigned - a.openAssigned ||
    b.visitsThisMonth - a.visitsThisMonth ||
    a.name.localeCompare(b.name)
  );
  return rows;
}

export type AlertKind =
  | "URGENT_REQUESTS"
  | "UNASSIGNED_REQUESTS"
  | "OVERDUE_INSTALLMENTS"
  | "CONTRACTS_EXPIRING"
  | "CONTRACTS_EXPIRED"
  | "LOW_STOCK"
  | "NEGATIVE_STOCK";

export type AlertSeverity = "HIGH" | "MEDIUM";

export interface ExpiringContract {
  id: string;
  contractNumber: string;
  customerName: string | null;
  endDate: string;
  daysLeft: number;
}

export interface DashboardAlert {
  kind: AlertKind;
  severity: AlertSeverity;
  href: string;
  count: number;
  totalAmount?: number;
  details?: ExpiringContract[];
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = { HIGH: 0, MEDIUM: 1 };

export function buildExpiringContracts(
  contracts: {
    id: string;
    contractNumber: string;
    endDate: Date | string;
    customer?: { name: string } | null;
  }[],
  now: Date
): ExpiringContract[] {
  const dayMs = 24 * 60 * 60 * 1000;
  return contracts
    .map((contract) => {
      const end = new Date(contract.endDate);
      const daysLeft = Math.ceil((end.getTime() - now.getTime()) / dayMs);
      return {
        id: contract.id,
        contractNumber: contract.contractNumber,
        customerName: contract.customer?.name ?? null,
        endDate: end.toISOString(),
        daysLeft,
      };
    })
    .filter((contract) => contract.daysLeft >= 0 && contract.daysLeft <= CONTRACT_EXPIRY_WINDOW_DAYS)
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export function buildAlerts(input: {
  urgentRequests: number;
  unassignedRequests: number;
  overdueInstallments: { count: number; totalAmount: number };
  expiringContracts: ExpiringContract[];
  /** Total count of expiring contracts (when `expiringContracts` is capped). */
  expiringCount?: number;
  /** Active contracts whose end date has already passed. */
  expiredContracts?: number;
  lowStockItems?: number;
  negativeStockItems?: number;
}): DashboardAlert[] {
  const alerts: DashboardAlert[] = [];

  if (input.urgentRequests > 0) {
    alerts.push({ kind: "URGENT_REQUESTS", severity: "HIGH", href: "/service-requests?scope=urgent", count: input.urgentRequests });
  }
  // HIGH, and above low stock: a negative balance means stock was sold that was
  // never there. It is an accounting hole to close, not a reorder reminder.
  if ((input.negativeStockItems ?? 0) > 0) {
    alerts.push({
      kind: "NEGATIVE_STOCK",
      severity: "HIGH",
      href: "/reports/negative-stock",
      count: input.negativeStockItems ?? 0,
    });
  }
  if (input.overdueInstallments.count > 0) {
    alerts.push({
      kind: "OVERDUE_INSTALLMENTS",
      severity: "HIGH",
      href: "/sales",
      count: input.overdueInstallments.count,
      totalAmount: input.overdueInstallments.totalAmount,
    });
  }
  if (input.unassignedRequests > 0) {
    alerts.push({ kind: "UNASSIGNED_REQUESTS", severity: "MEDIUM", href: "/service-requests?scope=unassigned", count: input.unassignedRequests });
  }
  if ((input.expiredContracts ?? 0) > 0) {
    alerts.push({
      kind: "CONTRACTS_EXPIRED",
      severity: "HIGH",
      href: "/contracts?filter=expired",
      count: input.expiredContracts ?? 0,
    });
  }
  const totalExpiring = input.expiringCount ?? input.expiringContracts.length;
  if (totalExpiring > 0) {
    alerts.push({
      kind: "CONTRACTS_EXPIRING",
      severity: "MEDIUM",
      href: "/contracts?filter=expiring",
      count: totalExpiring,
      details: input.expiringContracts.slice(0, 5),
    });
  }
  if ((input.lowStockItems ?? 0) > 0) {
    alerts.push({ kind: "LOW_STOCK", severity: "MEDIUM", href: "/inventory?filter=low", count: input.lowStockItems ?? 0 });
  }

  alerts.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return alerts;
}

export interface RecentRequestRow {
  id: string;
  requestNumber: string;
  description: string;
  priority: string;
  status: string;
  createdAt: Date | string;
  customerName: string;
  machineSerial: string | null;
  engineerName: string | null;
}

export interface RecentRequestView {
  id: string;
  requestNumber: string;
  description: string;
  priority: string;
  status: string;
  createdAt: string;
  customerName: string;
  machineSerial: string | null;
  engineerName: string | null;
}

export function toRecentRequestViews(rows: {
  id: string;
  requestNumber: string;
  description: string;
  priority: string;
  status: string;
  createdAt: Date | string;
  customer?: { name: string } | null;
  machine?: { serialNumber: string } | null;
  engineer?: { name: string } | null;
}[]): RecentRequestView[] {
  return rows.map((row) => ({
    id: row.id,
    requestNumber: row.requestNumber,
    description: row.description,
    priority: row.priority,
    status: row.status,
    createdAt: new Date(row.createdAt).toISOString(),
    customerName: row.customer?.name ?? "—",
    machineSerial: row.machine?.serialNumber ?? null,
    engineerName: row.engineer?.name ?? null,
  }));
}

export interface DashboardPayload {
  role?: string;
  view?: "MANAGEMENT" | "ENGINEER";
  monthStart: string;
  generatedAt: string;
  kpis: {
    openRequests: number;
    urgentRequests: number;
    unassignedRequests: number;
    visitsThisMonth: number;
    activeContracts: number;
    machinesInService: number;
    /** Approved sale returns inside the month. */
    returnsTotal?: number;
    /** Sales net of trade-ins and returns. */
    netSalesTotal?: number;
  };
  machineStatuses: MachineStatusCounts;
  showCompanyPerformance?: boolean;
  companies: CompanyPerformance[];
  alerts: DashboardAlert[];
  recentRequests: RecentRequestView[];
  engineerWorkload: EngineerWorkloadRow[];
}
