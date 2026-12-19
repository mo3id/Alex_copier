import { requireAuthWithPermissions } from "@/lib/auth-helpers";
import { getNotificationsEnabled, getUnreadNotificationsCount } from "@/lib/notifications";
import DashboardShell, { type InitialPermissions } from "@/components/DashboardShell";
import type { SessionUser } from "@/components/SessionUserProvider";

/**
 * Resolves the session and the permission matrix once, on the server, and hands
 * them to the client shell.
 *
 * Two rules here:
 *  - a failed lookup never takes the dashboard down; the shell falls back to
 *    asking for the permissions itself, exactly as it did before;
 *  - nothing is awaited that a page needs, so the page's own request can start
 *    on the first paint.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  let initialPermissions: InitialPermissions | null = null;
  let initialSession: SessionUser | null = null;
  let initialNotifications: { unreadCount: number; disabled: boolean } | null = null;
  try {
    const user = await requireAuthWithPermissions();
    if (user) {
      // The badge is part of the shell, so it travels with the shell. One count
      // query here saves the client a notifications round trip on every load.
      const [unreadCount, enabled] = await Promise.all([
        getUnreadNotificationsCount(user.id),
        getNotificationsEnabled(),
      ]);
      initialNotifications = { unreadCount, disabled: !enabled };
      initialSession = {
        id: user.id,
        name: (user.name as string | null | undefined) ?? null,
        email: (user.email as string | null | undefined) ?? null,
        role: user.role,
        roleName: user.permissions.roleName,
        companyId: user.companyId ?? null,
      };
      initialPermissions = {
        userId: user.id,
        roleKey: user.permissions.roleKey,
        isSystem: user.permissions.isSystem,
        pages: [...user.permissions.pages],
        actions: [...user.permissions.actions],
      };
    }
  } catch {
    // Database blip or a broken session: the shell asks for the permissions the
    // way it always did instead of failing the whole dashboard.
    initialPermissions = null;
    initialSession = null;
    initialNotifications = null;
  }

  return (
    <DashboardShell
      initialPermissions={initialPermissions}
      initialNotifications={initialNotifications}
      initialSession={initialSession}
    >
      {children}
    </DashboardShell>
  );
}
