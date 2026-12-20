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
  // The ledger screens read the same permission as their endpoints
  // ("companies"). Without a rule here the middleware let every signed-in role
  // open them and the page showed an empty table instead of a refusal.
  { prefix: "/accounting", page: "companies" },
  { prefix: "/accounts", page: "companies" },
  { prefix: "/treasury", page: "treasury" },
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
  { prefix: "/users", page: "settings" },
  { prefix: "/settings/roles", page: "ADMIN" },
  { prefix: "/settings", page: "settings" },
  { prefix: "/error-reports", page: "ADMIN" },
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
  "hrPayroll",
  "investors",
  "companies",
  "settings",
];

export function isBlockedForRole(role: string | null | undefined, pathname: string): boolean {
  if (role !== "SALES_EMPLOYEE") return false;
  const page = requiredPageForPath(pathname);
  if (page === "ADMIN") return true;
  return page !== null && SALES_EMPLOYEE_BLOCKED_PAGES.includes(page);
}
