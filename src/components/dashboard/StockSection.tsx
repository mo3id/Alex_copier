"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { StockBlock } from "./types";
import { Card, SectionHeader, Stat, count, money, moneyExact, percent } from "./ui";

/**
 * What is standing on the shelf, and how much of it has not moved.
 *
 * Dead stock is the number nobody could see before: it is the largest asset in
 * this business and the easiest to forget. It gets the same weight as the total.
 */
export default function StockSection({
  data,
  labels,
  locale,
  showCompanyTable,
}: {
  data: StockBlock;
  labels: DashboardLabels;
  locale: string | undefined;
  showCompanyTable: boolean;
}) {
  // Every share on this card arrives computed: a percentage the browser works
  // out of two rounded numbers can disagree with the report that made them.
  const deadShare = data.deadPct;

  return (
    <Card section="stock">
      <SectionHeader
        section="stock"
        title={labels.stock.title}
        subtitle={labels.stock.subtitle}
        action={
          <IntentLink href="/inventory" className="text-xs font-medium text-blue-600 hover:underline">
            {labels.common.details} ←
          </IntentLink>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={labels.stock.value}
          value={money(data.totalValue, locale)}
          hint={`${labels.stock.parts}: ${money(data.value, locale)} · ${labels.stock.machines}: ${money(
            data.machinesValue,
            locale,
          )}`}
        />
        <Stat
          label={labels.stock.dead}
          value={money(data.deadValue, locale)}
          hint={`${percent(deadShare, locale)} ${labels.stock.deadShare} · ${count(data.deadItems, locale)} ${labels.stock.items}`}
          tone={data.deadValue > 0 ? "warning" : "positive"}
        />
        <Stat
          label={labels.stock.low}
          value={count(data.low, locale)}
          tone={data.low > 0 ? "warning" : "default"}
        />
        <Stat
          label={labels.stock.negative}
          value={count(data.negative, locale)}
          hint={data.negative > 0 ? moneyExact(data.negativeValue, locale) : undefined}
          tone={data.negative > 0 ? "negative" : "positive"}
        />
      </div>

      <p className="mb-3 text-[11px] text-slate-400">
        {labels.stock.dead}: {labels.stock.deadHint}
      </p>

      {showCompanyTable && data.byCompany.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="pb-2 pe-2 text-start font-medium">{labels.stock.company}</th>
                <th className="pb-2 pe-2 text-start font-medium">{labels.stock.value}</th>
                <th className="pb-2 pe-2 text-start font-medium">{labels.stock.dead}</th>
                <th className="pb-2 text-start font-medium">{labels.stock.items}</th>
              </tr>
            </thead>
            <tbody>
              {data.byCompany.map((row) => (
                <tr key={row.companyId} className="border-b border-slate-50 last:border-0">
                  <td className="py-2 pe-2 font-medium text-slate-700">{row.companyName ?? row.companyId}</td>
                  <td className="py-2 pe-2 tabular-nums text-slate-800">{moneyExact(row.value, locale)}</td>
                  <td className="py-2 pe-2 tabular-nums text-amber-700">{moneyExact(row.deadValue, locale)}</td>
                  <td className="py-2 tabular-nums text-slate-600">{count(row.items, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}
