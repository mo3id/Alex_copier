/**
 * The shape GET /api/dashboard returns for a management reader.
 *
 * Kept in one place so the page and its sections cannot drift from the route:
 * a field renamed on the server breaks the build here instead of rendering
 * `undefined` on the screen.
 */

export type PeriodKey = "all" | "month" | "last_month" | "last30" | "last90" | "today";

export type AgeBucketKey = "0-30" | "31-60" | "61-90" | "90+" | "no_invoice";

export interface CompanyOption {
  id: string;
  name: string;
  nameAr: string | null;
}

export interface DashboardPermissions {
  cash?: boolean;
  receivables?: boolean;
  sales?: boolean;
  stock?: boolean;
  contracts?: boolean;
  companies?: boolean;
  purchases?: boolean;
  payroll?: boolean;
  investors?: boolean;
}

export interface TreasuryTile {
  id: string;
  name: string;
  code: string;
  type: string;
  balance: number;
  companyId: string | null;
  companyName: string | null;
}

export interface CashBlock {
  total: number;
  treasuries: TreasuryTile[];
  in: number;
  out: number;
  net: number;
  count: number;
  todayIn: number;
  todayOut: number;
  todayCount: number;
  negative: { id: string; name: string; balance: number }[];
  negativeTotal: number;
}

export interface DebtorRow {
  customerId: string;
  name: string;
  companyId: string | null;
  companyName: string | null;
  balance: number;
  oldestDays: number | null;
  oldestInvoiceDate: string | null;
}

export interface ReceivablesBlock {
  total: number;
  buckets: { key: AgeBucketKey; amount: number }[];
  customers: number;
  top: DebtorRow[];
  openInvoicesTotal: number;
  uncoveredInvoices: number;
  overdue90Customers: number;
}

export interface CompanySalesRow {
  companyId: string;
  companyName: string | null;
  orders: number;
  netSales: number;
  returns: number;
  tradeIn: number;
  revenue: number;
  cost: number;
  margin: number;
  marginPct: number | null;
}

export interface SalesBlock {
  orders: number;
  netSales: number;
  returns: number;
  tradeIn: number;
  revenue: number;
  cost: number;
  margin: number;
  marginPct: number | null;
  previous: {
    revenue: number;
    margin: number;
    orders: number;
    marginPct: number | null;
  };
  revenueChangePct: number | null;
  marginChangePct: number | null;
  byCompany: CompanySalesRow[];
  previousIsMonth: boolean;
}

export interface CompanyStockRow {
  companyId: string;
  companyName: string | null;
  value: number;
  items: number;
  deadValue: number;
  deadItems: number;
}

export interface StockBlock {
  value: number;
  items: number;
  deadValue: number;
  deadItems: number;
  low: number;
  negative: number;
  negativeValue: number;
  deadCutoffDays: number;
  byCompany: CompanyStockRow[];
}

export interface OperationsBlock {
  active: number;
  expiredButActive: number;
  expiring30: number;
  expiring60: number;
  openRequests: number;
  expiringList: {
    id: string;
    contractNumber: string;
    customerName: string | null;
    endDate: string;
    daysLeft: number;
  }[];
}

export interface SuppliersBlock {
  count: number;
  openingPosted: boolean;
  payable: number | null;
  purchases: number;
  payments: number;
}

export interface PayrollBlock {
  employees: number;
  netDue: number;
  pendingRuns: number;
  latest: { period: string; status: string; net: number; paid: number } | null;
}

export interface InvestorsBlock {
  count: number;
  capital: number;
  distributed: number;
  pending: number;
  lastDistributionAt: string | null;
}

export interface TrendPoint {
  month: string;
  revenue: number;
  margin: number;
}

export interface DashboardAlertRow {
  kind: string;
  severity: "HIGH" | "MEDIUM";
  count: number;
  amount?: number;
  href: string;
}

export interface ManagementDashboard {
  role: string;
  view: "MANAGEMENT";
  generatedAt: string;
  period: {
    key: PeriodKey;
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
    previousIsMonth: boolean;
  };
  companyId: string | null;
  companies: CompanyOption[];
  permissions: DashboardPermissions;
  cash: CashBlock | null;
  receivables: ReceivablesBlock | null;
  sales: SalesBlock | null;
  stock: StockBlock | null;
  operations?: never;
  contracts: OperationsBlock;
  machines: Record<string, number>;
  suppliers: SuppliersBlock | null;
  payroll: PayrollBlock | null;
  investors: InvestorsBlock | null;
  trend: TrendPoint[];
  alerts: DashboardAlertRow[];
}

export interface EngineerDashboard {
  role: string;
  view: "ENGINEER";
  generatedAt: string;
  period: { key: PeriodKey; from: string; to: string };
  companyId: null;
  companies: CompanyOption[];
  permissions: Record<string, never>;
  kpis: {
    openRequests: number;
    urgentRequests: number;
    visitsThisPeriod: number;
  };
  alerts: {
    kind: string;
    severity: "HIGH" | "MEDIUM";
    href: string;
    count: number;
    totalAmount?: number;
    details?: { id: string; contractNumber: string; customerName: string | null; endDate: string; daysLeft: number }[];
  }[];
  recentRequests: {
    id: string;
    requestNumber: string;
    description: string;
    priority: string;
    status: string;
    createdAt: string;
    customerName: string;
    machineSerial: string | null;
    engineerName: string | null;
  }[];
  engineerWorkload: {
    engineerId: string;
    name: string;
    visitsThisMonth: number;
    openAssigned: number;
  }[];
}

export type DashboardPayload = ManagementDashboard | EngineerDashboard;
