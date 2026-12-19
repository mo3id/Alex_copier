// Server-side RBAC resolution.
//
// The system already calls prisma.user.findUnique on every authenticated
// request (to re-check isActive), so the user's roleId is read there for free —
// a role reassignment therefore applies on the very next request, with no
// re-login. The permission set for a role is cached in memory and keyed by
// roleId, so the cost is one query per role per TTL, not per request.
//
// Cache invalidation
//   • a write in this process drops the affected role immediately
//   • other processes pick the change up within PERMISSION_CACHE_TTL_MS
//   • the browser polls getPermissionStamp() and refetches when it moves, so
//     the sidebar and buttons update live without a logout
//
// Resolve legacy accounts by the built-in role key, never by its display name.

import { prisma } from "@/lib/prisma";
import { ACTION_KEYS, isActionKey, type ActionKey } from "@/lib/rbac-catalog";
import { isIrreducibleRole, type Page } from "@/lib/permissions";

/** How long a resolved role is trusted before it is re-read. */
export const PERMISSION_CACHE_TTL_MS = 15_000;

export interface RolePermissions {
  roleId: string;
  roleKey: string;
  /**
   * The role's own name, as the roles screen shows it. The header prints this
   * under the user's name; without it the shell fell back to the enum base and
   * an engineer read «موظف» under his own name.
   */
  roleName: string | null;
  isSystem: boolean;
  /** Pages the role may open. */
  pages: Set<Page>;
  /** `${page}:${action}` for every action the role may perform. */
  actions: Set<string>;
}

interface CacheEntry {
  value: RolePermissions;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();
/** De-duplicates concurrent misses for the same role. */
const inflight = new Map<string, Promise<RolePermissions>>();

export function actionRef(page: string, action: string): string {
  return `${page}:${action}`;
}

/** Drop one role, or the whole cache when called with no argument. */
export function invalidatePermissionCache(roleId?: string): void {
  // An earlier read must not refill the cache after a permission write.
  inflight.clear();
  if (!roleId) {
    cache.clear();
    return;
  }
  for (const [key, entry] of cache) {
    // The same live role can be cached for linked and legacy users.
    if (entry.value.roleId === roleId) cache.delete(key);
  }
}

type RoleLookup = { id: string } | { key: string };

async function loadRolePermissions(where: RoleLookup): Promise<RolePermissions> {
  const role = await prisma.role.findUnique({
    where,
    select: {
      id: true,
      key: true,
      name: true,
      isSystem: true,
      pages: { where: { canView: true }, select: { page: { select: { key: true } } } },
      actionPermissions: {
        where: { isAllowed: true },
        select: { action: { select: { key: true, page: { select: { key: true } } } } },
      },
    },
  });

  if (!role) {
    // A dangling roleId must fail closed, never open.
    return { roleId: "id" in where ? where.id : "", roleKey: "", roleName: null, isSystem: false, pages: new Set(), actions: new Set() };
  }

  const pages = new Set<Page>();
  const actions = new Set<string>();

  for (const { page } of role.pages) pages.add(page.key as Page);
  for (const { action } of role.actionPermissions) {
    actions.add(actionRef(action.page.key, action.key));
  }

  return { roleId: role.id, roleKey: role.key, roleName: role.name ?? null, isSystem: role.isSystem, pages, actions };
}

export async function getRolePermissions(roleId: string | null | undefined): Promise<RolePermissions | null> {
  if (!roleId) return null;

  return getPermissionsFor({ id: roleId });
}

async function getPermissionsFor(where: RoleLookup): Promise<RolePermissions> {
  const cacheKey = "id" in where ? `id:${where.id}` : `key:${where.key}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const pending = inflight.get(cacheKey);
  if (pending) return pending;

  const promise = loadRolePermissions(where)
    .then((value) => {
      if (inflight.get(cacheKey) === promise) {
        cache.set(cacheKey, { value, expiresAt: Date.now() + PERMISSION_CACHE_TTL_MS });
      }
      return value;
    })
    .finally(() => {
      if (inflight.get(cacheKey) === promise) inflight.delete(cacheKey);
    });

  inflight.set(cacheKey, promise);
  return promise;
}

export interface ResolvedPermissions extends RolePermissions {
  fromDatabase: boolean;
}

/** Read the saved matrix for both current role links and legacy built-in roles. */
export async function resolvePermissions(input: {
  roleId?: string | null;
  role?: string | null;
}): Promise<ResolvedPermissions | null> {
  // Never replace an explicit, broken role link with a different role.
  const fromDb = input.roleId
    ? await getRolePermissions(input.roleId)
    : input.role
      ? await getPermissionsFor({ key: input.role })
      : null;
  return fromDb?.roleKey ? { ...fromDb, fromDatabase: true } : null;
}

export function canViewPage(perms: ResolvedPermissions | null, page: Page): boolean {
  if (!perms) return false;
  // Protected roles retain their existing access. Editable roles get exactly
  // the pages and actions saved in the matrix.
  if (isIrreducibleRole(perms.roleKey)) return true;
  if (!perms.pages.has(page)) return false;
  // A page the matrix grants while withholding its view action is a door the
  // user cannot open: the sidebar must hide it and the page must refuse, so the
  // two never disagree. Roles with no actions recorded for the page at all keep
  // the page, so older matrices are not emptied by this rule.
  const hasActionsForPage = [...perms.actions].some((key) => key.startsWith(`${page}:`));
  if (hasActionsForPage && !perms.actions.has(`${page}:view`)) return false;
  return true;
}

export function canPerformAction(
  perms: ResolvedPermissions | null,
  page: Page,
  action: ActionKey
): boolean {
  if (!perms) return false;
  if (isIrreducibleRole(perms.roleKey)) return true;
  // No action means no page, so a hidden page cannot be acted on.
  if (!perms.pages.has(page)) return false;

  return perms.actions.has(actionRef(page, action));
}

// ───────────────────────────────────────────────────────────────────────────
// Change stamp — lets a browser notice that the matrix moved
// ───────────────────────────────────────────────────────────────────────────

/**
 * Cheap fingerprint of the whole RBAC state. Derived from the Role table rather
 * than a dedicated counter so no extra table is needed: editing a role's
 * permissions touches its updatedAt, and creating or deleting a role changes
 * the count.
 */
export async function getPermissionStamp(): Promise<string> {
  const roles = await prisma.role.findMany({ select: { updatedAt: true } });
  if (roles.length === 0) return "0:empty";
  const newest = roles.reduce((max, r) => (r.updatedAt > max ? r.updatedAt : max), roles[0].updatedAt);
  return `${roles.length}:${newest.getTime()}`;
}

/** Normalise and validate an action key coming from a request. */
export function parseAction(value: unknown): ActionKey | null {
  return typeof value === "string" && isActionKey(value) ? value : null;
}

export { ACTION_KEYS };
