"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { InvestorsBlock, PayrollBlock, SuppliersBlock } from "./types";
import { Card, SectionHeader, Stat, count, money, moneyExact } from "./ui";

/**
 * The three blocks a manager reads after the cash and the debt: what we owe the
 * suppliers, what the payroll still has to pay, and what the investors put in
 * and took out.
 *
 * Suppliers are the honest case: the system has no supplier balance, so unless
 * the company posted its opening balances the card shows the period's payments
 * and says so, instead of inventing a payable from purchase orders that never
 * carried the opening debt.
 */
export default function MoneyOpsSection({
  suppliers,
  payroll,
  investors,
  labels,
  locale,
}: {
  suppliers: SuppliersBlock | null;
  payroll: PayrollBlock | null;
  investors: InvestorsBlock | null;
  labels: DashboardLabels;
  locale: string | undefined;
}) {
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      {suppliers ? (
        <Card section="suppliers">
          <SectionHeader
            section="suppliers"
            title={labels.moneyOps.suppliersTitle}
            action={
              <IntentLink href="/suppliers" className="text-xs font-medium text-blue-600 hover:underline">
                {labels.common.details} ←
              </IntentLink>
            }
          />
          <div className="space-y-2">
            <Stat
              label={labels.moneyOps.payable}
              value={moneyExact(suppliers.payable, locale)}
              tone={suppliers.payable > 0 ? "warning" : "default"}
            />
            {!suppliers.openingPosted ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
                {labels.moneyOps.openingMissing}
              </p>
            ) : null}
            <div className="grid grid-cols-2 gap-2">
              <Stat label={labels.moneyOps.purchases} value={money(suppliers.purchases, locale)} />
              <Stat label={labels.moneyOps.payments} value={money(suppliers.payments, locale)} />
            </div>
            <p className="text-[11px] text-slate-400">
              {count(suppliers.count, locale)} {labels.moneyOps.suppliers}
            </p>
            {suppliers.ageing.some((row) => row.amount > 0) ? (
              <div className="rounded-xl border border-white/70 bg-white/70 px-3 py-2">
                <p className="text-[11px] font-semibold text-slate-700">{labels.moneyOps.ageing}</p>
                <ul className="mt-1 space-y-1">
                  {suppliers.ageing.map((row) => (
                    <li key={row.key}>
                      <div className="flex items-baseline justify-between gap-2 text-[10.5px] text-slate-600">
                        <span>{labels.moneyOps.ageingBuckets[row.key] ?? row.key}</span>
                        <span className="font-semibold tabular-nums text-slate-800">
                          {moneyExact(row.amount, locale)}
                        </span>
                      </div>
                      <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-rose-100">
                        <div className="h-full bg-rose-400" style={{ width: `${row.pct}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </Card>
      ) : null}

      {payroll ? (
        <Card section="payroll">
          <SectionHeader
            section="payroll"
            title={labels.moneyOps.payrollTitle}
            action={
              <IntentLink href="/hr/payroll" className="text-xs font-medium text-blue-600 hover:underline">
                {labels.common.details} ←
              </IntentLink>
            }
          />
          <div className="space-y-2">
            <Stat
              label={labels.moneyOps.netDue}
              value={moneyExact(payroll.netDue, locale)}
              tone={payroll.netDue > 0 ? "warning" : "positive"}
              hint={
                payroll.pendingRuns > 0
                  ? `${count(payroll.pendingRuns, locale)} ${labels.moneyOps.pendingRuns}`
                  : undefined
              }
            />
            <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
              <p className="text-[11px] font-medium text-slate-500">{labels.moneyOps.latest}</p>
              {payroll.latest ? (
                <p className="mt-1 text-sm text-slate-700">
                  <span className="font-semibold tabular-nums">{payroll.latest.period}</span>
                  {" · "}
                  <span className="tabular-nums">{money(payroll.latest.net, locale)}</span>
                  {" · "}
                  <span className="text-xs text-slate-500">
                    {labels.moneyOps.payrollStatus[payroll.latest.status] ?? payroll.latest.status}
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-sm text-slate-400">{labels.moneyOps.noRun}</p>
              )}
              <p className="mt-0.5 text-[11px] text-slate-400">
                {count(payroll.employees, locale)} {labels.moneyOps.employees}
              </p>
            </div>
          </div>
        </Card>
      ) : null}

      {investors ? (
        <Card section="investors">
          <SectionHeader
            section="investors"
            title={labels.moneyOps.investorsTitle}
            action={
              <IntentLink href="/investors" className="text-xs font-medium text-blue-600 hover:underline">
                {labels.common.details} ←
              </IntentLink>
            }
          />
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <Stat label={labels.moneyOps.capital} value={money(investors.capital, locale)} />
              <Stat label={labels.moneyOps.distributed} value={money(investors.distributed, locale)} />
            </div>
            <Stat
              label={labels.moneyOps.monthlyAccrual}
              value={moneyExact(investors.monthlyAccrual, locale)}
            />
            <Stat
              label={labels.moneyOps.pendingDist}
              value={moneyExact(investors.pending, locale)}
              tone={investors.pending > 0 ? "warning" : "default"}
            />
            <p className="text-[11px] text-slate-400">
              {labels.moneyOps.lastDistribution}:{" "}
              {investors.lastDistributionAt
                ? new Date(investors.lastDistributionAt).toLocaleDateString(
                    locale === "en" ? "en-GB" : "ar-EG-u-nu-latn",
                    { timeZone: "Africa/Cairo" },
                  )
                : labels.moneyOps.noDistribution}
              {investors.count > 0
                ? ` · ${count(investors.count, locale)} ${labels.moneyOps.investorOne}`
                : ""}
            </p>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
