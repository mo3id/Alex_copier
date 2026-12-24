import { ROLES } from "@/lib/permissions";

/** The value the role select holds for a role invented on the roles screen. */
export const CUSTOM_ROLE_PREFIX = "role:";

/**
 * The value the user dialog's role select holds for one user.
 *
 * Every user row carries a `roleRef`, because the enum column is mirrored into a
 * Role row: an accountant's `roleRef` is the built-in «المحاسب» role. Reading
 * any `roleRef` as a custom role put `role:<id>` in the select, no option
 * matched it, and the browser painted the first option — so the edit dialog
 * opened on «المدير العام» for an accountant, a company manager and everyone
 * else. A built-in role is named by its key; only a role the roles screen
 * invented is named by its id.
 */
export function roleValueOf(user: {
  role: string;
  roleRef?: { id: string; key?: string | null } | null;
}): string {
  const ref = user.roleRef;
  const isBuiltIn = Boolean(ref?.key) && (ROLES as readonly string[]).includes(ref!.key as string);
  if (ref?.id && !isBuiltIn) return `${CUSTOM_ROLE_PREFIX}${ref.id}`;
  return user.role;
}
