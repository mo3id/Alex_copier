"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { SalesBlock } from "./types";
import { Card, SectionHeader, Stat, count, money, moneyExact, percent, signedPercent } from "./ui";

/**
 * What the month sold, what it cost, and what is left — next to the same
 * figures for the window before it, because a number without a comparison tells
 * a manager nothing about whether the month is good.
 */
export default function SalesSection({
  data,
  labels,
  locale,
  periodLabel,
  showCompanyTable,
}: {
  data: SalesBlock;
  labels: DashboardLabels;
  locale: string | undefined;
  periodLabel: string;
  showCompanyTable: boolean;
}) {
  const previousLabel = data.previousIsMonth ? labels.sales.previousMonth : labels.sales.previousPeriod;
  // "1 invoices" reads as a bug in an English screen; Arabic has no plural mark
  // on a counted noun after 3, so only the English side needs the switch.
  const ordersLabel = locale === "en" && data.orders === 1 ? "invoice" : labels.sales.orders;
  const revenueChange = signedPercent(data.revenueChangePct, locale);
  const marginChange = signedPercent(data.marginChangePct, locale);

  return (
    <Card>
      <SectionHeader
        title={labels.sales.title}
        subtitle={labels.sales.subtitle}
        action={
          <IntentLink href="/sales" className="text-xs font-medium text-blue-600 hover:underline">
            {labels.common.details} ←
          </IntentLink>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={`${labels.sales.revenue} · ${periodLabel}`}
          value={money(data.revenue, locale)}
          hint={
            revenueChange
              ? `${revenueChange} ${labels.sales.vs} ${previousLabel}: ${money(data.previous.revenue, locale)}`
              : labels.sales.noComparison
          }
          tone={data.revenue > 0 ? "default" : "warning"}
        />
        <Stat label={labels.sales.cost} value={money(data.cost, locale)} />
        <Stat
          label={labels.sales.margin}
          value={money(data.margin, locale)}
          tone={data.margin < 0 ? "negative" : "positive"}
          hint={
            marginChange
              ? `${marginChange} ${labels.sales.vs} ${previousLabel}: ${money(data.previous.margin, locale)}`
              : undefined
          }
        />
        <Stat
          label={labels.sales.marginPct}
          value={percent(data.marginPct, locale)}
          hint={`${count(data.orders, locale)} ${ordersLabel} · ${labels.sales.returns}: ${money(
            data.returns,
            locale,
          )}`}
        />
      </div>

      {showCompanyTable && data.byCompany.length > 0 ? (
        <>
          <h3 className="mb-2 text-sm font-semibold text-slate-700">{labels.sales.byCompany}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="pb-2 pe-2 text-start font-medium">{labels.sales.company}</th>
                  <th className="pb-2 pe-2 text-start font-medium">{labels.sales.revenue}</th>
                  <th className="pb-2 pe-2 text-start font-medium">{labels.sales.cost}</th>
                  <th className="pb-2 pe-2 text-start font-medium">{labels.sales.margin}</th>
                  <th className="pb-2 pe-2 text-start font-medium">{labels.sales.marginPct}</th>
                  <th className="pb-2 text-start font-medium">{labels.sales.orders}</th>
                </tr>
              </thead>
              <tbody>
                {data.byCompany.map((row) => (
                  <tr key={row.companyId} className="border-b border-slate-50 last:border-0">
                    <td className="py-2 pe-2 font-medium text-slate-700">{row.companyName ?? row.companyId}</td>
                    <td className="py-2 pe-2 tabular-nums text-emerald-700">{moneyExact(row.revenue, locale)}</td>
                    <td className="py-2 pe-2 tabular-nums text-rose-700">{moneyExact(row.cost, locale)}</td>
                    <td
                      className={`py-2 pe-2 font-semibold tabular-nums ${
                        row.margin < 0 ? "text-rose-700" : "text-slate-800"
                      }`}
                    >
                      {moneyExact(row.margin, locale)}
                    </td>
                    <td className="py-2 pe-2 tabular-nums text-slate-600">{percent(row.marginPct, locale)}</td>
                    <td className="py-2 tabular-nums text-slate-600">{count(row.orders, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <p className="mt-3 text-[11px] leading-relaxed text-slate-400">{labels.sales.estimateNote}</p>
    </Card>
  );
}
