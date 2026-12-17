import { requireAuthWithPermissions } from "@/lib/auth-helpers";
import DashboardShell, { type InitialPermissions } from "@/components/DashboardShell";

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
  try {
    const user = await requireAuthWithPermissions();
    if (user) {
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
  }

  return <DashboardShell initialPermissions={initialPermissions}>{children}</DashboardShell>;
}
