"use client";

import type { DashboardLabels } from "./labels";
import type { CompanyTreasuryRow } from "./types";
import { Card, SectionHeader, money, moneyExact } from "./ui";

/**
 * Each company's own box, and what the month still has to pay from it.
 *
 * This is the owner's end-of-month question, and it has a shape the group total
 * cannot answer: a company earns, it moves the cash out to the shared box, and
 * the investor's monthly profit, the payroll and the utilities are still due.
 * Every figure here is a movement the treasury recorded — nothing is estimated.
 */
export default function CompanyTreasuriesSection({
  rows,
  labels,
  locale,
}: {
  rows: CompanyTreasuryRow[];
  labels: DashboardLabels;
  locale: string | undefined;
}) {
  return (
    <Card section="companyTreasury">
      <SectionHeader
        section="companyTreasury"
        title={labels.companyTreasury.title}
        subtitle={labels.companyTreasury.subtitle}
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs text-slate-500">
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.company}</th>
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.opening}</th>
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.incoming}</th>
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.outgoing}</th>
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.toShared}</th>
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.closing}</th>
              <th className="pb-2 pe-2 text-start font-medium">{labels.companyTreasury.commitments}</th>
              <th className="pb-2 text-start font-medium">{labels.companyTreasury.net}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const commitments =
                row.commitments.investorProfit + row.commitments.payroll + row.commitments.expenses;
              const left = row.closing - commitments;
              return (
                <tr key={row.companyId} className="border-b border-slate-50 last:border-0">
                  <td className="py-2 pe-2 font-medium text-slate-700">{row.companyName ?? row.companyId}</td>
                  <td className="py-2 pe-2 tabular-nums text-slate-600">{moneyExact(row.opening, locale)}</td>
                  <td className="py-2 pe-2 tabular-nums text-emerald-700">{moneyExact(row.incoming, locale)}</td>
                  <td className="py-2 pe-2 tabular-nums text-rose-700">{moneyExact(row.outgoing, locale)}</td>
                  <td className="py-2 pe-2 tabular-nums text-amber-700">{moneyExact(row.toShared, locale)}</td>
                  <td className="py-2 pe-2 font-semibold tabular-nums text-slate-800">
                    {moneyExact(row.closing, locale)}
                  </td>
                  <td className="py-2 pe-2 text-xs text-slate-500">
                    <span className="block">
                      {labels.companyTreasury.investorProfit}: {money(row.commitments.investorProfit, locale)}
                    </span>
                    <span className="block">
                      {labels.companyTreasury.payroll}: {money(row.commitments.payroll, locale)}
                    </span>
                    <span className="block">
                      {labels.companyTreasury.expenses}: {money(row.commitments.expenses, locale)}
                    </span>
                  </td>
                  <td
                    className={`py-2 font-semibold tabular-nums ${left < 0 ? "text-rose-700" : "text-slate-800"}`}
                  >
                    {moneyExact(left, locale)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
