"use client";

import { useSessionUser } from "@/components/SessionUserProvider";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import RolesPermissionsPage from "@/components/roles/RolesPermissionsPage";
import PrinterLoader from "@/components/PrinterLoader";
import { isRolesAdminRole } from "@/lib/permissions";

/**
 * The roles screen is about the system itself rather than a business page, so
 * it is gated on the role key instead of a page permission.
 *
 * The API routes under /api/roles repeat this check on every request — this is
 * only so a non-admin does not see an empty screen before the first fetch 403s.
 */
export default function RolesPage() {
  const sessionUser = useSessionUser();
  const status = sessionUser.ready ? "authenticated" : "loading";
  const session = sessionUser.user ? { user: sessionUser.user } : null;
  const router = useRouter();
  const role = (session?.user as { role?: string } | undefined)?.role;

  const isAdmin = isRolesAdminRole(role);

  useEffect(() => {
    if (status === "authenticated" && !isAdmin) router.replace("/unauthorized");
  }, [status, isAdmin, router]);

  if (status === "loading" || !isAdmin) {
    // A non-admin keeps the loader up until router.replace lands, so the screen
    // never flashes empty on the way to /unauthorized.
    return <PrinterLoader fullScreen label="" />;
  }

  return <RolesPermissionsPage />;
}
