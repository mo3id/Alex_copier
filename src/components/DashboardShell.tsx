"use client";

import Sidebar from "@/components/Sidebar";
import Header from "@/components/Header";
import UIProvider from "@/components/UIProvider";
import RouteGuard from "@/components/RouteGuard";
import PageHelp from "@/components/PageHelp";
import { PermissionsProvider } from "@/components/PermissionsProvider";
import type { InitialPermissions } from "@/components/PermissionsProvider";

export type { InitialPermissions };
import { SidebarProvider } from "@/components/SidebarContext";
import { NotificationsProvider } from "@/components/NotificationsProvider";
import { SessionUserProvider, type SessionUser } from "@/components/SessionUserProvider";
import { useI18n } from "@/i18n/context";
import { usePathname } from "next/navigation";

const pageTitles: Record<string, string> = {
  "/": "dashboard.title",
  "/guides": "navigation.guides",
  "/machines": "machines.title",
  "/customers": "customers.title",
  "/engineers": "engineers.title",
  "/service-requests": "serviceRequests.title",
  "/tests": "copierTests.pageTitle",
  "/contracts": "contracts.title",
  "/purchases": "purchases.title",
  "/sales": "sales.title",
  "/returns": "returns.title",
  "/inventory": "inventory.title",
  "/inventory/settings": "inventory.settingsTitle",
  "/products": "products.title",
  "/workshop": "workshop.title",
  "/expenses": "finance.title",
  "/treasury": "treasury.title",
  "/treasury/receipt": "navigation.treasuryReceipt",
  "/treasury/payment": "navigation.treasuryPayment",
  "/settlements": "settlements.title",
  "/reports": "reports.title",
  "/reports/contracts": "reports.contractProfitability",
  "/reports/engineers": "reports.engineerPerformance",
  "/reports/cash": "reports.liveCashPosition",
  "/reports/inspection": "reports.machinesNeedingInspection",
  "/reports/warranties": "reports.expiringWarranties",
  "/reports/satisfaction": "reports.customerSatisfaction",
  "/reports/investors": "reports.investorDistribution",
  "/reports/spare-parts": "reports.sparePartsMatrix",
  "/reports/negative-stock": "reports.negativeStockReport",
  "/users": "users.title",
  "/settings": "users.title",
  "/settings/roles": "roles.title",
  "/companies": "companies.title",
  "/investors": "investors.title",
  "/hr/employees": "hr.employees.title",
  "/suppliers": "suppliers.title",
  "/notifications": "notifications.title",
  "/warehouses": "navigation.warehouses",
  "/trade-ins": "navigation.tradeIns",
  "/workshop-daily": "navigation.workshopDaily",
  "/hr": "navigation.hrDashboard",
  "/hr/attendance": "navigation.hrAttendance",
  "/hr/leaves": "navigation.hrLeaves",
  "/hr/payroll": "navigation.hrPayroll",
  "/hr/departments": "navigation.hrDepartments",
  "/error-reports": "navigation.errorReports",
};

/**
 * Dynamic routes cannot be listed above because their id is only known at
 * runtime. Longest prefix wins, so `/customers/x/tests` matches before the
 * generic `/customers`.
 */
const pageTitlePrefixes: [string, string][] = [
  ["/customers/", "copierTests.title"],
];

/**
 * The client half of the dashboard layout: everything that needs the browser —
 * the sidebar, the header, the toast/confirm providers and the route guard.
 *
 * It is a client component only because those pieces are; the session and the
 * permission set are resolved on the server and passed in, so the shell does not
 * have to ask for them again before a page can start loading its own data.
 */
export default function DashboardShell({
  children,
  initialPermissions,
  initialNotifications,
  initialSession,
}: {
  children: React.ReactNode;
  initialPermissions: InitialPermissions | null;
  initialNotifications: { unreadCount: number; disabled: boolean } | null;
  initialSession: SessionUser | null;
}) {
  const pathname = usePathname();
  const { t, dir } = useI18n();

  const prefixTitle = pageTitlePrefixes.find(([prefix]) => pathname.startsWith(prefix))?.[1];
  const titleKey = pageTitles[pathname] || prefixTitle || "dashboard.title";

  return (
    <div
      className="flex h-screen overflow-hidden bg-gray-50 dark:bg-slate-950"
      dir={dir}
    >
      <SessionUserProvider initial={initialSession}>
      <PermissionsProvider initial={initialPermissions}>
        <SidebarProvider>
          <NotificationsProvider initial={initialNotifications}>
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col min-h-0">
            <Header title={t(titleKey)} />
            {/* pb-24 keeps the last row of every table clear of the fixed page-guide
                button: it sat on top of the pagination and swallowed the click on the
                last page numbers. */}
            <main className="flex-1 overflow-y-auto overflow-x-hidden p-3 pb-24 sm:p-5 sm:pb-24 lg:p-6 lg:pb-24">
              <UIProvider><RouteGuard>{children}</RouteGuard><PageHelp /></UIProvider>
            </main>
          </div>
          </NotificationsProvider>
        </SidebarProvider>
      </PermissionsProvider>
      </SessionUserProvider>
    </div>
  );
}
