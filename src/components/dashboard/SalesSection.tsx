"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { SalesBlock, TrendPoint, VatBlock } from "./types";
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
  trend,
  vat,
}: {
  data: SalesBlock;
  labels: DashboardLabels;
  locale: string | undefined;
  periodLabel: string;
  showCompanyTable: boolean;
  trend: TrendPoint[];
  vat?: VatBlock | null;
}) {
  const previousLabel = data.previousIsMonth ? labels.sales.previousMonth : labels.sales.previousPeriod;
  // "1 invoices" / "١ فواتير" read as a bug: one invoice takes the singular.
  const ordersLabel =
    data.orders === 1 ? (locale === "en" ? "invoice" : "فاتورة") : labels.sales.orders;
  const revenueChange = signedPercent(data.revenueChangePct, locale);
  const marginChange = signedPercent(data.marginChangePct, locale);

  return (
    <Card section="sales">
      <SectionHeader
        section="sales"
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

      {trend.length > 0 ? (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <p className="mb-2 text-xs font-medium text-slate-500">{labels.moneyOps.trendTitle}</p>
          <div className="flex items-end gap-2" dir="ltr">
            {(() => {
              const peak = Math.max(1, ...trend.map((point) => point.revenue));
              return trend.map((point) => {
                const monthLabel = new Date(`${point.month}-01T00:00:00Z`).toLocaleDateString(
                  locale === "en" ? "en-GB" : "ar-EG-u-nu-latn",
                  { month: "short", timeZone: "UTC" },
                );
                return (
                  <div key={point.month} className="flex-1 text-center">
                    <div
                      className="relative mx-auto flex h-16 w-full max-w-[34px] items-end justify-center"
                      title={`${monthLabel}: ${money(point.revenue, locale)} · ${labels.moneyOps.trendMargin} ${money(point.margin, locale)}`}
                    >
                      <div
                        className="w-full rounded-t bg-sky-200"
                        style={{ height: `${Math.max(2, (point.revenue / peak) * 100)}%` }}
                      />
                      <div
                        className="absolute bottom-0 w-1/2 rounded-t bg-emerald-500/70"
                        style={{ height: `${Math.max(0, (point.margin / peak) * 100)}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[10px] text-slate-400">{monthLabel}</p>
                  </div>
                );
              });
            })()}
          </div>
          <p className="mt-1 flex items-center gap-3 text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm bg-sky-200" /> {labels.moneyOps.trendRevenue}
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-sm bg-emerald-500/70" /> {labels.moneyOps.trendMargin}
            </span>
          </p>
        </div>
      ) : null}

      {vat ? (
        <div className="mt-3 rounded-xl border border-sky-100 bg-white/70 px-3 py-2">
          <p className="text-[11px] font-semibold text-slate-700">{labels.vat.title}</p>
          <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-slate-600">
            <span>
              {labels.vat.output}:{" "}
              <span className="font-semibold tabular-nums text-slate-800">{moneyExact(vat.output, locale)}</span>
            </span>
            <span>
              {labels.vat.input}:{" "}
              <span className="font-semibold text-amber-700">{labels.common.noData}</span>
            </span>
            <span>
              {labels.vat.due}:{" "}
              <span className="font-semibold tabular-nums text-slate-800">{moneyExact(vat.due, locale)}</span>
            </span>
          </div>
          {vat.input === null ? (
            <p className="mt-1 text-[10px] leading-relaxed text-slate-400">{labels.vat.inputMissing}</p>
          ) : null}
        </div>
      ) : null}

      <p className="mt-3 text-[11px] leading-relaxed text-slate-400">{labels.sales.estimateNote}</p>
    </Card>
  );
}
