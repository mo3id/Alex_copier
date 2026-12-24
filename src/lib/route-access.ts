// Central route -> page matrix (T42).
//
// One table says which RBAC page a dashboard URL belongs to. It is used by the
// edge middleware (hard blocks for roles that must never reach a page), by the
// client route guard in the dashboard layout, and by tests. API routes keep
// their own server guards (requirePageAccess / requireAction); this table does
// not replace them.

import type { Page } from "@/lib/permissions";

export type RouteRule = { prefix: string; page: Page | "ADMIN" };

/** Routes explicitly open to any signed-in user without a page permission key. */
export const PUBLIC_AUTHENTICATED_ROUTES = ["/guides", "/unauthorized"] as const;

/** Longest prefix wins. Exact "/" maps to dashboard. */
export const ROUTE_RULES: RouteRule[] = [
  { prefix: "/", page: "dashboard" },
  { prefix: "/dashboard", page: "dashboard" },
  { prefix: "/notifications", page: "dashboard" },
  { prefix: "/machines", page: "machines" },
  { prefix: "/customers", page: "customers" },
  { prefix: "/engineers", page: "engineers" },
  { prefix: "/service-requests", page: "serviceRequests" },
  { prefix: "/contracts", page: "contracts" },
  { prefix: "/purchases", page: "purchases" },
  { prefix: "/sales", page: "sales" },
  { prefix: "/inventory/settings", page: "inventorySettings" },
  { prefix: "/inventory", page: "inventory" },
  { prefix: "/warehouses", page: "warehouses" },
  { prefix: "/products", page: "products" },
  { prefix: "/trade-ins", page: "tradeIns" },
  { prefix: "/workshop-daily", page: "workshopDaily" },
  { prefix: "/workshop", page: "workshop" },
  { prefix: "/expenses", page: "finance" },
  // The ledger screens have their own keys now. They used to borrow
  // "companies", so the matrix could not grant or withhold the journal or the
  // chart of accounts on its own.
  { prefix: "/accounting", page: "journal" },
  { prefix: "/accounts", page: "chartOfAccounts" },
  { prefix: "/treasury", page: "treasury" },
  // The two cash vouchers are their own screens: a role may be allowed to hand
  // out a receipt without being allowed to open the treasury itself.
  { prefix: "/treasury/receipt", page: "cashReceipt" },
  { prefix: "/treasury/payment", page: "cashPayment" },
  { prefix: "/companies", page: "companies" },
  { prefix: "/settlements", page: "settlements" },
  { prefix: "/reports", page: "reports" },
  { prefix: "/suppliers", page: "suppliers" },
  { prefix: "/investors", page: "investors" },
  { prefix: "/returns", page: "returns" },
  { prefix: "/tests", page: "copierTests" },
  { prefix: "/hr/employees", page: "hrEmployees" },
  { prefix: "/hr/attendance", page: "hrAttendance" },
  { prefix: "/hr/leaves", page: "hrLeaves" },
  { prefix: "/hr/payroll", page: "hrPayroll" },
  { prefix: "/hr/departments", page: "hrSettings" },
  { prefix: "/hr", page: "hrDashboard" },
  { prefix: "/audit-log", page: "auditLog" },
  { prefix: "/users", page: "users" },
  { prefix: "/settings/roles", page: "rolesPermissions" },
  { prefix: "/settings", page: "settings" },
  { prefix: "/error-reports", page: "errorReports" },
];

function matches(pathname: string, prefix: string): boolean {
  if (prefix === "/") return pathname === "/";
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** The page (or "ADMIN") a pathname requires, or null for explicitly public authenticated routes. */
export function requiredPageForPath(pathname: string): Page | "ADMIN" | null {
  if (PUBLIC_AUTHENTICATED_ROUTES.some((p) => matches(pathname, p))) {
    return null;
  }
  let best: RouteRule | null = null;
  for (const rule of ROUTE_RULES) {
    if (matches(pathname, rule.prefix) && (!best || rule.prefix.length > best.prefix.length)) {
      best = rule;
    }
  }
  return best ? best.page : null;
}

/**
 * Pages the owner decided a sales employee must never open, whatever the role
 * matrix says (T42). The matrix already omits them; this is the second lock.
 */
export const SALES_EMPLOYEE_BLOCKED_PAGES: Page[] = [
  "treasury",
  "cashReceipt",
  "cashPayment",
  "hrPayroll",
  "investors",
  "companies",
  "chartOfAccounts",
  "journal",
  "settings",
  "users",
  "rolesPermissions",
  "errorReports",
];

/**
 * Hard blocks per role, enforced by the middleware before the page renders.
 *
 * The matrix already withholds these pages; this is the second lock, so a role
 * that was granted the page by mistake still cannot open it by typing the URL.
 * Momen's decision of 24/12 12:59 took the treasury away from the maintenance
 * and workshop managers — they read cash numbers from `/reports/cash`.
 */
export const ROLE_BLOCKED_PAGES: Partial<Record<string, Page[]>> = {
  SALES_EMPLOYEE: SALES_EMPLOYEE_BLOCKED_PAGES,
  MAINTENANCE_MANAGER: ["treasury", "cashReceipt", "cashPayment"],
  WORKSHOP_MANAGER: ["treasury", "cashReceipt", "cashPayment"],
};

export function isBlockedForRole(role: string | null | undefined, pathname: string): boolean {
  const blocked = role ? ROLE_BLOCKED_PAGES[role] : undefined;
  if (!blocked) return false;
  const page = requiredPageForPath(pathname);
  if (page === "ADMIN") return true;
  return page !== null && blocked.includes(page);
}
