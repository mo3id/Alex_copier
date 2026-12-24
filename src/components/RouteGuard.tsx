"use client";

import { usePathname } from "next/navigation";
import { useSessionUser } from "@/components/SessionUserProvider";
import type { ReactNode } from "react";
import RequirePermission from "@/components/RequirePermission";
import { isRolesAdminRole } from "@/lib/permissions";
import { requiredPageForPath } from "@/lib/route-access";

/**
 * Applies the central route matrix to every dashboard page (T42), so a user who
 * types a URL by hand sees "unauthorized" instead of the page. The API guards
 * remain the real security boundary.
 */
export default function RouteGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const sessionUser = useSessionUser();
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const required = requiredPageForPath(pathname);

  if (required === null) return <>{children}</>;

  if (required === "ADMIN") {
    const role = (session?.user as { role?: string } | undefined)?.role;
    // The session is read before the page is shown: an admin screen used to
    // render its contents for a frame while nobody knew who was asking.
    if (!sessionUser.ready) return <RequirePermission pages={[]}>{children}</RequirePermission>;
    if (session && !isRolesAdminRole(role)) {
      return <RequirePermission pages={[]}>{children}</RequirePermission>;
    }
    return <>{children}</>;
  }

  return <RequirePermission pages={required}>{children}</RequirePermission>;
}
