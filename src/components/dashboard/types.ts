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
  /**
   * Every row that touched the box, cancellations included. The cards above
   * read live money only; this is the figure to show when someone wants the
   * gross, and it is never called «صافي».
   */
  gross?: { in: number; out: number; todayIn: number; todayOut: number };
  /** How much of the gross is a voucher that was reversed, or its reversal. */
  reversed?: { in: number; out: number; todayIn: number; todayOut: number };
  negative: { id: string; name: string; balance: number }[];
  negativeTotal: number;
  /** Transfers between our own boxes, reported apart from in/out. */
  transfers: { count: number; amount: number };
  /** Settlements not verified yet: cash that may or may not be ours. */
  pendingSettlements: { count: number; amount: number };
  /** The boxes that belong to no company, i.e. the group's shared cash. */
  sharedTotal: number;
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
  overdue30Customers: number;
  overdue30Amount: number;
  /** Open invoices minus the balance the statements carry. */
  invoicesGap: number;
  /** Money customers left with us: the other side of the same coin. */
  creditTotal: number;
  creditCustomers: number;
}

export interface CompanySalesRow {
  companyId: string;
  companyName: string | null;
  orders: number;
  netSales: number;
  vat: number;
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
  vat: number;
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
  /** Spare parts on the shelf. */
  value: number;
  items: number;
  /** Machines standing in the warehouse. */
  machinesValue: number;
  machinesItems: number;
  /** Both together: what the shelf is worth. */
  totalValue: number;
  deadValue: number;
  deadItems: number;
}

export interface StockBlock {
  /** Spare parts only. */
  value: number;
  items: number;
  machinesValue: number;
  machinesItems: number;
  /** Spare parts plus machines: the figure the card leads with. */
  totalValue: number;
  deadValue: number;
  deadItems: number;
  /** Dead value against the goods actually held, so it never exceeds 100. */
  deadPct: number | null;
  positiveValue: number;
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

export interface AgeBucketRow {
  key: string;
  amount: number;
  suppliers: number;
  pct: number;
}

export interface SuppliersBlock {
  count: number;
  /** Whether the opening supplier balances are posted in the book. */
  openingPosted: boolean;
  payable: number;
  purchases: number;
  payments: number;
  ageing: AgeBucketRow[];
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
  /** What the investor statement accrues for an active month, all investors. */
  monthlyAccrual: number;
  distributed: number;
  pending: number;
  lastDistributionAt: string | null;
}

/** Where the cash came from, and what it went on, by party. */
export interface FlowBlock {
  in: { key: string; amount: number; pct: number }[];
  out: { key: string; amount: number; pct: number }[];
}

export interface VatBlock {
  output: number;
  /** null while purchase invoices carry no tax field. */
  input: number | null;
  due: number;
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

/**
 * The strip at the top of the page. Every figure is built on the server: the
 * browser formats what it is given and computes nothing of its own, so the
 * number on the screen and the number in the report are the same number.
 */
export interface TopBlock {
  cashAvailable: number;
  cashTotal: number;
  todayIn: number;
  todayOut: number;
  todayNet: number;
  todayCount: number;
  receivableTotal: number;
  receivableOverdue30: number;
  receivableOverdue30Customers: number;
  creditTotal: number;
  payableTotal: number;
  payableIsComplete: boolean;
  payrollDue: number;
  vatOutput: number;
  vatInput: number | null;
  monthRevenue: number;
  monthCost: number;
  monthExpenses: number;
  monthPayroll: number;
  monthProfit: number;
  discrepancies: {
    count: number;
    amount: number;
    treasuryDrift: { count: number; amount: number };
    pendingSettlements: { count: number; amount: number };
    negativeStock: { count: number; amount: number };
  };
}

/** One company's own box: what moved, and what the month still has to pay. */
export interface CompanyTreasuryRow {
  companyId: string;
  companyName: string | null;
  opening: number;
  incoming: number;
  outgoing: number;
  toShared: number;
  fromShared: number;
  closing: number;
  commitments: { investorProfit: number; payroll: number; expenses: number };
}

export interface ManagementDashboard {
  role: string;
  view: "MANAGEMENT";
  top: TopBlock;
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
  companyTreasury: CompanyTreasuryRow[] | null;
  flow: FlowBlock | null;
  vat: VatBlock | null;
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
