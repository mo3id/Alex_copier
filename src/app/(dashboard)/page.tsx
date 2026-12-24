"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n, type TFn } from "@/i18n/context";
import IntentLink from "@/components/IntentLink";
import PrinterLoader from "@/components/PrinterLoader";
import { signInAgain } from "@/lib/boot-guard";
import { DateTimeCell } from "@/components/DateTimeCell";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { formatNumberByLocale } from "@/lib/format-number";
import { usePermissions } from "@/components/PermissionsProvider";
import { requiredPageForPath } from "@/lib/route-access";
import { isRolesAdminRole } from "@/lib/permissions";
import { useSessionUser } from "@/components/SessionUserProvider";
import AlertsSection from "@/components/dashboard/AlertsSection";
import CashSection from "@/components/dashboard/CashSection";
import DashboardFilters from "@/components/dashboard/DashboardFilters";
import MoneyOpsSection from "@/components/dashboard/MoneyOpsSection";
import OperationsSection from "@/components/dashboard/OperationsSection";
import ReceivablesSection from "@/components/dashboard/ReceivablesSection";
import SalesSection from "@/components/dashboard/SalesSection";
import StockSection from "@/components/dashboard/StockSection";
import { dashboardLabels } from "@/components/dashboard/labels";
import TopStrip from "@/components/dashboard/TopStrip";
import type {
  DashboardPayload,
  EngineerDashboard,
  ManagementDashboard,
  PeriodKey,
} from "@/components/dashboard/types";
import { EmptyCard, count } from "@/components/dashboard/ui";
import CompanyTreasuriesSection from "@/components/dashboard/CompanyTreasuriesSection";
import FlowSection from "@/components/dashboard/FlowSection";

const PRIORITY_LABELS = (t: TFn): Record<string, string> => ({
  NORMAL: t("ui.normal"),
  IMPORTANT: t("ui.important"),
  URGENT: t("ui.urgent"),
  EMERGENCY: t("ui.emergency"),
});

const STATUS_LABELS = (t: TFn): Record<string, string> => ({
  NEW: t("ui.new"),
  ASSIGNED: t("ui.assigned"),
  VISITED: t("ui.visited"),
  RESOLVED: t("ui.resolved_2"),
  NOT_RESOLVED: t("ui.notResolved"),
  REASSIGNED: t("ui.reassigned"),
  CLOSED: t("ui.closed"),
});

const priorityColors: Record<string, string> = {
  NORMAL: "bg-gray-100 text-gray-800",
  IMPORTANT: "bg-yellow-100 text-yellow-800",
  URGENT: "bg-orange-100 text-orange-800",
  EMERGENCY: "bg-red-100 text-red-800",
};

const statusColors: Record<string, string> = {
  NEW: "bg-blue-100 text-blue-800",
  ASSIGNED: "bg-purple-100 text-purple-800",
  VISITED: "bg-yellow-100 text-yellow-800",
  NOT_RESOLVED: "bg-red-100 text-red-800",
  REASSIGNED: "bg-indigo-100 text-indigo-800",
};

type QuickAction = { label: string; href: string; color: string };

const getQuickActions = (role?: string): QuickAction[] => {
  if (role === "ENGINEER") {
    return [
      { label: "dashboard.serviceQueue", href: "/service-requests", color: "bg-amber-50 text-amber-700 hover:bg-amber-100" },
      { label: "dashboard.openRequests", href: "/service-requests", color: "bg-blue-50 text-blue-700 hover:bg-blue-100" },
      { label: "dashboard.urgentRequests", href: "/service-requests", color: "bg-red-50 text-red-700 hover:bg-red-100" },
      { label: "dashboard.visitsThisMonth", href: "/service-requests", color: "bg-cyan-50 text-cyan-700 hover:bg-cyan-100" },
    ];
  }
  return [
    { label: "dashboard.addMachine", href: "/machines?add=1", color: "bg-blue-50 text-blue-700 hover:bg-blue-100" },
    { label: "dashboard.createServiceRequest", href: "/service-requests?add=1", color: "bg-amber-50 text-amber-700 hover:bg-amber-100" },
    { label: "dashboard.newSale", href: "/sales?add=1", color: "bg-green-50 text-green-700 hover:bg-green-100" },
    { label: "dashboard.addCustomer", href: "/customers?add=1", color: "bg-purple-50 text-purple-700 hover:bg-purple-100" },
  ];
};

/**
 * The dashboard.
 *
 * An engineer lands on his queue. The manager and the accountants land on the
 * money: cash in the treasuries now, who owes us and for how long, what the
 * month sold against what it cost, and what is standing on the shelf. Every
 * block is gated by the page it belongs to, so a role that cannot open the
 * treasury never receives its numbers.
 */
export default function Dashboard() {
  const { can } = usePermissions();
  const sessionUser = useSessionUser();
  const role = sessionUser.user?.role ?? null;
  const { t, locale } = useI18n();
  const labels = dashboardLabels(locale);

  const [data, setData] = useState<DashboardPayload | null>(null);
  const [failed, setFailed] = useState(false);
  // Ten seconds with nothing on screen is a failure the user can act on, not a
  // loading state to keep staring at.
  const [slowLoad, setSlowLoad] = useState(false);
  const [companyId, setCompanyId] = useState("");
  const [period, setPeriod] = useState<PeriodKey>("all");

  const canOpen = (href: string): boolean => {
    const path = href.split("?")[0];
    const required = requiredPageForPath(path);
    if (required === null) return true;
    if (required === "ADMIN") return isRolesAdminRole(role);
    return can(required);
  };

  const loadDashboard = useCallback(async () => {
    // A dashboard request that never answers used to leave the splash spinning
    // for ever, with no word and no way out. It now gives up on its own and the
    // screen offers the reason and a retry.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const params = new URLSearchParams({ period });
      if (companyId) params.set("companyId", companyId);
      const res = await fetch(`/api/dashboard?${params.toString()}`, { cache: "no-store", signal: controller.signal });
      // An expired session is a door, not a broken screen: sign in again instead
      // of sitting on the splash with a request that will never succeed.
      if (res.status === 401) {
        signInAgain();
        return;
      }
      if (!res.ok) throw new Error("request failed");
      setData((await res.json()) as DashboardPayload);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      clearTimeout(timer);
    }
  }, [companyId, period]);

  const { refresh, refreshing } = useAutoRefresh(loadDashboard, [
    "sales", "purchases", "returns", "service-requests", "contracts", "machines", "inventory",
    "customers", "engineers", "settlements", "expenses", "investors", "notifications", "treasury",
  ]);

  // The first paint and every filter change go through the same deduped path.
  // `refresh` is deliberately referentially stable, so it cannot be the thing
  // that notices a filter change: with only [refresh] here the labels switched
  // to «الشهر الماضي» while the cards kept the numbers of the previous fetch.
  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, companyId]);

  useEffect(() => {
    if (data) {
      setSlowLoad(false);
      return;
    }
    const timer = setTimeout(() => setSlowLoad(true), 10_000);
    return () => clearTimeout(timer);
  }, [data]);

  const periodLabel = labels.periods[period];

  const periodRangeLabel = useMemo(() => {
    if (!data) return "";
    // "All periods" has no real start or end: the API fills 2000 and 2100 so the
    // query is unbounded, and printing those dates read as «1 يناير – 1 يناير».
    if (period === "all") return periodLabel;
    const from = new Date(data.period.from);
    const to = new Date(data.period.to);
    const format = (date: Date) =>
      date.toLocaleDateString(locale === "en" ? "en-GB" : "ar-EG-u-nu-latn", {
        timeZone: "Africa/Cairo",
        day: "numeric",
        month: "short",
      });
    return `${format(from)} – ${format(to)}`;
  }, [data, locale, period, periodLabel]);

  if (failed && !data) {
    return (
      <div dir={locale === "en" ? "ltr" : "rtl"} className="text-center py-16">
        <p className="text-red-600 mb-4">{t("common.error")}</p>
        <button
          onClick={() => {
            setFailed(false);
            void refresh();
          }}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }

  if (!data) {
    return (
      <div dir={locale === "en" ? "ltr" : "rtl"} className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
        <PrinterLoader label={t("dashboard.loadingDashboard")} />
        {slowLoad && (
          <div className="text-center">
            <p className="text-sm text-amber-700">{t("dashboard.loadTimedOut")}</p>
            <button
              onClick={() => {
                setSlowLoad(false);
                void refresh();
              }}
              className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              {t("common.retry")}
            </button>
          </div>
        )}
      </div>
    );
  }

  const header = (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      {/* A phone gives the filters their own row. As a plain flex-1 beside the
          header buttons this box was 25px wide, so the company tabs scrolled
          inside a 23px sliver instead of across the screen. */}
      <div className="flex-[1_1_100%] sm:flex-[1_1_0%]">
        <DashboardFilters
          companies={data.companies ?? []}
          companyId={companyId}
          period={period}
          labels={labels}
          locale={locale}
          loading={refreshing}
          onCompanyChange={setCompanyId}
          onPeriodChange={setPeriod}
        />
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-gray-400">
          {periodRangeLabel} · {t("dashboard.updatedAt")}:{" "}
          {new Date(data.generatedAt).toLocaleString(locale === "en" ? "en-GB" : "ar-EG-u-nu-latn", {
            timeZone: "Africa/Cairo",
          })}
        </span>
        <RefreshButton onRefresh={refresh} refreshing={refreshing} />
      </div>
    </div>
  );

  const failureBanner = failed ? (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
      <span>{t("dashboard.refreshFailed")}</span>
      <button type="button" onClick={() => void refresh()} className="font-semibold underline">
        {t("common.retry")}
      </button>
    </div>
  ) : null;

  const quickActions = (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="mb-4 text-base font-semibold text-slate-800">{t("dashboard.quickActions")}</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {getQuickActions(data.role)
          .filter((action) => canOpen(action.href))
          .map((action) => (
            <IntentLink
              key={action.label}
              href={action.href}
              className={`block rounded-xl px-4 py-5 text-center text-sm font-medium transition ${action.color}`}
            >
              {t(action.label)}
            </IntentLink>
          ))}
      </div>
    </div>
  );

  // ── Engineer: the queue he works from ────────────────────────────────────
  if (data.view === "ENGINEER") {
    const engineer = data as EngineerDashboard;
    const kpis = [
      { key: "openRequests", value: engineer.kpis.openRequests, href: "/service-requests?scope=open", color: "bg-blue-500" },
      { key: "urgentRequests", value: engineer.kpis.urgentRequests, href: "/service-requests?scope=urgent", color: "bg-red-500" },
      { key: "visitsThisMonth", value: engineer.kpis.visitsThisPeriod, href: "/service-requests?scope=month", color: "bg-cyan-500" },
    ];

    return (
      <div dir={locale === "en" ? "ltr" : "rtl"}>
        {header}
        {failureBanner}
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3">
          {kpis
            .filter((kpi) => canOpen(kpi.href))
            .map((kpi) => (
              <IntentLink
                key={kpi.key}
                href={kpi.href}
                className="rounded-xl bg-white p-4 shadow-sm transition hover:shadow-md"
              >
                <p className="mb-1 text-xs text-gray-500">{t(`dashboard.${kpi.key}`)}</p>
                <span className={`inline-flex rounded-md px-2 py-0.5 text-lg font-bold text-white tabular-nums ${kpi.color}`}>
                  {formatNumberByLocale(kpi.value, locale, { maximumFractionDigits: 0 })}
                </span>
              </IntentLink>
            ))}
        </div>

        {engineer.alerts.length > 0 && (
          <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-800">{t("dashboard.alertsTitle")}</h2>
            <ul className="space-y-2">
              {engineer.alerts.filter((alert) => canOpen(alert.href)).map((alert) => (
                <li key={alert.kind}>
                  <IntentLink
                    href={alert.href}
                    className="block rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800"
                  >
                    {labels.alerts.kinds[alert.kind] ?? t(`dashboard.alerts.${alert.kind}`)} ({count(alert.count, locale)})
                  </IntentLink>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-slate-800">{t("dashboard.serviceQueue")}</h2>
          {engineer.recentRequests.length === 0 ? (
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead>
                  <tr className="border-b border-gray-200 text-sm text-gray-500">
                    <th className="pb-2 px-2 text-start font-medium">#</th>
                    <th className="pb-2 px-2 text-start font-medium">{t("common.description")}</th>
                    <th className="pb-2 px-2 text-start font-medium">{t("serviceRequests.customer")}</th>
                    <th className="pb-2 px-2 text-start font-medium">{t("serviceRequests.priority")}</th>
                    <th className="pb-2 px-2 text-start font-medium">{t("serviceRequests.status")}</th>
                    <th className="pb-2 px-2 text-start font-medium">{t("common.date")}</th>
                  </tr>
                </thead>
                <tbody>
                  {engineer.recentRequests.map((request) => (
                    <tr key={request.id} className="border-b border-gray-50 last:border-0">
                      <td className="py-2 px-2 text-xs text-gray-500">{request.requestNumber}</td>
                      <td className="py-2 px-2 max-w-[220px] truncate text-sm">{request.description}</td>
                      <td className="py-2 px-2 whitespace-nowrap text-sm">{request.customerName}</td>
                      <td className="py-2 px-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs ${priorityColors[request.priority] || ""}`}>
                          {PRIORITY_LABELS(t)[request.priority] || request.priority}
                        </span>
                      </td>
                      <td className="py-2 px-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs ${statusColors[request.status] || "bg-gray-100 text-gray-800"}`}>
                          {STATUS_LABELS(t)[request.status] || request.status}
                        </span>
                      </td>
                      <td className="py-2 px-2 whitespace-nowrap text-xs text-gray-400">
                        <DateTimeCell value={request.createdAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {quickActions}
      </div>
    );
  }

  // ── Management: the money ────────────────────────────────────────────────
  const management = data as ManagementDashboard;
  const permissions = management.permissions ?? {};

  // A section with nothing to say costs one line, not a card. On a client's
  // screen a card of zeros reads as a broken page; the line says why it is empty
  // so the reader knows whether to wait for data or go looking for it.
  const isEmpty = {
    cash: !management.cash || management.cash.treasuries.length === 0,
    receivables:
      !management.receivables ||
      (management.receivables.total === 0 &&
        management.receivables.creditTotal === 0 &&
        management.receivables.openInvoicesTotal === 0),
    sales: !management.sales || management.sales.orders === 0,
    stock:
      !management.stock ||
      (management.stock.totalValue === 0 &&
        management.stock.items === 0 &&
        management.stock.machinesItems === 0),
    companyTreasury:
      !management.companyTreasury ||
      management.companyTreasury.every(
        (row) =>
          row.closing === 0 &&
          row.incoming === 0 &&
          row.outgoing === 0 &&
          row.commitments.investorProfit === 0 &&
          row.commitments.payroll === 0 &&
          row.commitments.expenses === 0,
      ),
    flow:
      !management.flow ||
      (management.flow.in.length === 0 && management.flow.out.length === 0),
    moneyOps:
      (!management.suppliers || management.suppliers.count === 0) &&
      (!management.payroll || management.payroll.employees === 0) &&
      (!management.investors || management.investors.count === 0),
    contracts:
      management.contracts.active === 0 &&
      management.contracts.expiredButActive === 0 &&
      management.contracts.openRequests === 0,
    alerts: (management.alerts ?? []).length === 0,
  };
  const showCompanyColumn = (management.companies?.length ?? 0) > 1 && management.companyId === null;

  return (
    <div dir={locale === "en" ? "ltr" : "rtl"}>
      {header}
      {failureBanner}

      <TopStrip
        data={management.top}
        labels={labels}
        locale={locale}
        show={{
          cash: Boolean(management.cash),
          receivables: Boolean(management.receivables),
          payable: Boolean(management.suppliers || management.payroll),
          sales: Boolean(management.sales),
        }}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {management.cash ? (
          isEmpty.cash ? (
            <div className="xl:col-span-2">
              <EmptyCard title={labels.cash.title} reason={labels.emptyReasons.cash} section="cash" />
            </div>
          ) : (
            <div className="xl:col-span-2">
              <CashSection data={management.cash} labels={labels} locale={locale} periodLabel={periodLabel} />
            </div>
          )
        ) : null}

        {management.companyTreasury ? (
          isEmpty.companyTreasury ? (
            <div className="xl:col-span-2">
              <EmptyCard title={labels.companyTreasury.title} reason={labels.emptyReasons.companyTreasury} section="companyTreasury" />
            </div>
          ) : (
            <div className="xl:col-span-2">
              <CompanyTreasuriesSection
                rows={management.companyTreasury}
                labels={labels}
                locale={locale}
              />
            </div>
          )
        ) : null}

        {management.flow ? (
          isEmpty.flow ? (
            <div className="xl:col-span-2">
              <EmptyCard title={labels.flow.title} reason={labels.emptyReasons.flow} section="companyTreasury" />
            </div>
          ) : (
            <div className="xl:col-span-2">
              <FlowSection data={management.flow} labels={labels} locale={locale} />
            </div>
          )
        ) : null}

        {management.receivables ? (
          isEmpty.receivables ? (
            <div className="xl:col-span-2">
              <EmptyCard title={labels.receivables.title} reason={labels.emptyReasons.receivables} section="receivables" />
            </div>
          ) : (
            <div className="xl:col-span-2">
              <ReceivablesSection
                data={management.receivables}
                labels={labels}
                locale={locale}
                showCompanyColumn={showCompanyColumn}
              />
            </div>
          )
        ) : null}

        {management.sales ? (
          isEmpty.sales ? (
            <EmptyCard title={labels.sales.title} reason={labels.emptyReasons.sales} />
          ) : (
            <SalesSection
              data={management.sales}
              labels={labels}
              locale={locale}
              periodLabel={periodLabel}
              showCompanyTable={showCompanyColumn || permissions.companies === true}
              trend={management.trend ?? []}
              vat={management.vat}
            />
          )
        ) : null}

        {management.stock ? (
          isEmpty.stock ? (
            <EmptyCard title={labels.stock.title} reason={labels.emptyReasons.stock} section="stock" />
          ) : (
            <StockSection
              data={management.stock}
              labels={labels}
              locale={locale}
              showCompanyTable={showCompanyColumn || permissions.companies === true}
            />
          )
        ) : null}

        {management.suppliers || management.payroll || management.investors ? (
          isEmpty.moneyOps ? (
            <div className="xl:col-span-2">
              <EmptyCard title={labels.moneyOps.suppliersTitle} reason={labels.emptyReasons.moneyOps} />
            </div>
          ) : (
            <div className="xl:col-span-2">
              <MoneyOpsSection
                suppliers={management.suppliers}
                payroll={management.payroll}
                investors={management.investors}
                labels={labels}
                locale={locale}
              />
            </div>
          )
        ) : null}

        {permissions.contracts ? (
          isEmpty.contracts ? (
            <div className="xl:col-span-2">
              <EmptyCard title={labels.operations.title} reason={labels.emptyReasons.contracts} />
            </div>
          ) : (
            <div className="xl:col-span-2">
              <OperationsSection
                data={management.contracts}
                machines={management.machines ?? {}}
                labels={labels}
                locale={locale}
              />
            </div>
          )
        ) : null}

        {isEmpty.alerts ? (
          <div className="xl:col-span-2">
            <EmptyCard title={labels.alerts.title} reason={labels.emptyReasons.alerts} />
          </div>
        ) : (
          <div className="xl:col-span-2">
            <AlertsSection alerts={management.alerts ?? []} labels={labels} locale={locale} />
          </div>
        )}

        <div className="xl:col-span-2">{quickActions}</div>
      </div>
    </div>
  );
}
