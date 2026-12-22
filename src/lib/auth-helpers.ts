import { auth } from "@/auth";
import { headers } from "next/headers";
import { setAuditActor } from "@/lib/audit-context";
import { prisma } from "@/lib/prisma";
import {
  canPerformAction,
  canViewPage,
  resolvePermissions,
  type ResolvedPermissions,
} from "@/lib/permissions-server";
import type { ActionKey } from "@/lib/rbac-catalog";
import { ROLES_ADMIN_ROLES, type Page } from "@/lib/permissions";
import { SALES_EMPLOYEE_BLOCKED_PAGES } from "@/lib/route-access";

function isSalesEmployeeBlocked(user: AuthedUser, page: Page): boolean {
  return user.role === "SALES_EMPLOYEE" && SALES_EMPLOYEE_BLOCKED_PAGES.includes(page);
}

/** The shape every guard hands back to a route handler. */
export interface AuthedUser {
  id: string;
  role?: string;
  roleId?: string | null;
  companyId?: string | null;
  companyAccessIds?: string[] | null;
  [key: string]: unknown;
}

export interface AuthedUserWithPermissions extends AuthedUser {
  permissions: ResolvedPermissions;
}

/**
 * Reads roleId alongside isActive from the row it is already fetching, so the
 * live role is known without an extra query and without trusting a stale JWT.
 */
export async function requireAuth(): Promise<AuthedUser | null> {
  const session = await auth();
  if (!session?.user) return null;

  const userId = (session.user as { id?: string }).id;
  if (!userId) return null;

  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      isActive: true,
      tokenVersion: true,
      role: true,
      roleId: true,
      // The role a user actually holds. `role` above is the base enum kept for
      // older comparisons; when an account is assigned a role through `roleId`
      // the enum can stay EMPLOYEE, and every role-based guard then refused a
      // user whose screens were open. The live role wins.
      roleRef: { select: { key: true } },
      companyId: true,
      companyAccess: { select: { companyId: true } },
    },
  });
  if (!dbUser || !dbUser.isActive) return null;

  // A cookie that outlived its session: the version it was issued with no longer
  // matches the row, which is what signing out (or a password change) does.
  const sessionVersion = (session.user as { tokenVersion?: number }).tokenVersion;
  if (typeof sessionVersion === "number" && sessionVersion !== dbUser.tokenVersion) return null;

  const effectiveRole = dbUser.roleRef?.key || dbUser.role;

  // Every write this request makes is attributed to this user. The screen is the
  // page that called the API, so the log can be read by screen, not only by table.
  try {
    const headerList = await headers();
    const referer = headerList.get("referer") ?? "";
    let screen: string | null = null;
    if (referer) {
      try {
        screen = new URL(referer).pathname;
      } catch {
        screen = null;
      }
    }
    // A write with no page behind it — an API call, a script, a backfill — still
    // has to say where it came from. The matched route is the closest honest
    // answer, and an empty column reads as a change with no origin.
    if (!screen) {
      screen = headerList.get("x-matched-path") ?? headerList.get("next-url") ?? null;
    }
    setAuditActor({
      id: dbUser.id,
      name: typeof session.user.name === "string" ? session.user.name : null,
      role: effectiveRole,
      companyId: dbUser.companyId,
      screen,
    });
  } catch {
    setAuditActor({ id: dbUser.id, role: effectiveRole, companyId: dbUser.companyId });
  }

  return {
    ...(session.user as Record<string, unknown>),
    id: dbUser.id,
    role: effectiveRole,
    roleId: dbUser.roleId,
    companyId: dbUser.companyId,
    companyAccessIds: (dbUser.companyAccess ?? []).map((c) => c.companyId),
  };
}

/**
 * requireAuth plus the resolved permission set. Preferred inside handlers that
 * need to check more than one thing, so the set is loaded once.
 */
export async function requireAuthWithPermissions(): Promise<AuthedUserWithPermissions | null> {
  const user = await requireAuth();
  if (!user) return null;
  const permissions = await resolvePermissions({ roleId: user.roleId, role: user.role });
  if (!permissions) return null;
  return { ...user, permissions };
}

export async function requirePageAccess(page: Page): Promise<AuthedUserWithPermissions | null> {
  const user = await requireAuthWithPermissions();
  if (!user) return null;
  if (isSalesEmployeeBlocked(user, page)) return null;
  if (!canViewPage(user.permissions, page)) return null;
  return user;
}

/**
 * Guard for endpoints that are legitimately backed by more than one page — a
 * company's financial report, for example, is reachable by "companies" and by
 * "reports". Passing a single page here would lock out roles that the sidebar
 * already lets through.
 */
export async function requireAnyPage(...pages: Page[]): Promise<AuthedUserWithPermissions | null> {
  const user = await requireAuthWithPermissions();
  if (!user) return null;
  if (user.role === "SALES_EMPLOYEE" && pages.some((page) => SALES_EMPLOYEE_BLOCKED_PAGES.includes(page))) return null;
  return pages.some((page) => !isSalesEmployeeBlocked(user, page) && canViewPage(user.permissions, page)) ? user : null;
}

/**
 * Action-level guard. This is what stops a caller who reaches an endpoint
 * directly — Postman, curl, a stale tab — from performing something the matrix
 * does not grant them. Hiding the button in the UI is a convenience, not the
 * control.
 *
 * Returns null on denial, matching the other guards; handlers translate that
 * into 401 (not signed in) or 403 (signed in, not allowed).
 */
export async function requireAction(
  page: Page,
  action: ActionKey
): Promise<AuthedUserWithPermissions | null> {
  const user = await requireAuthWithPermissions();
  if (!user) return null;
  if (isSalesEmployeeBlocked(user, page)) return null;
  if (!canPerformAction(user.permissions, page, action)) return null;
  return user;
}

/**
 * As requireAction, but for a list of actions where holding any one is enough —
 * a route that both creates and updates, for instance.
 */
export async function requireAnyAction(
  page: Page,
  ...actions: ActionKey[]
): Promise<AuthedUserWithPermissions | null> {
  const user = await requireAuthWithPermissions();
  if (!user) return null;
  if (isSalesEmployeeBlocked(user, page)) return null;
  if (!actions.some((action) => canPerformAction(user.permissions, page, action))) return null;
  return user;
}

/**
 * Restricted to a named role. Still used for the handful of endpoints that are
 * about the system itself rather than a page — creating users, the roles
 * matrix, the data reset.
 */
export async function requireRole(...roles: string[]): Promise<AuthedUser | null> {
  const user = await requireAuth();
  if (!user) return null;
  if (!user.role || !roles.includes(user.role)) return null;
  return user;
}

/** Full-access roles, by role key. Used by the RBAC and user admin endpoints. */
export async function requireSuperAdmin(): Promise<AuthedUser | null> {
  return requireRole(...ROLES_ADMIN_ROLES);
}

export { canPerformAction, canViewPage };
export type { ActionKey, Page };
