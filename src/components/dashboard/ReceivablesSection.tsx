"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { AgeBucketKey, ReceivablesBlock } from "./types";
import { Card, SectionHeader, Stat, count, money, moneyExact } from "./ui";

const BUCKET_COLORS: Record<AgeBucketKey, string> = {
  "0-30": "bg-emerald-400",
  "31-60": "bg-amber-400",
  "61-90": "bg-orange-400",
  "90+": "bg-rose-500",
  no_invoice: "bg-slate-300",
};

const BUCKET_ORDER: AgeBucketKey[] = ["0-30", "31-60", "61-90", "90+", "no_invoice"];

/**
 * Who owes us, and since when.
 *
 * The total is the customer-ledger balance — what the books carry. The ageing
 * comes from the invoices: each customer's balance is applied to their oldest
 * open invoice first, which is how a customer paying a lump sum clears them.
 * Whatever the ledger holds that no invoice explains sits in its own bucket
 * instead of being aged as if it were new.
 */
export default function ReceivablesSection({
  data,
  labels,
  locale,
  showCompanyColumn,
}: {
  data: ReceivablesBlock;
  labels: DashboardLabels;
  locale: string | undefined;
  showCompanyColumn: boolean;
}) {
  const barTotal = data.buckets.reduce((sum, bucket) => sum + bucket.amount, 0);
  const rows = BUCKET_ORDER.map((key) => ({
    key,
    amount: data.buckets.find((bucket) => bucket.key === key)?.amount ?? 0,
  })).filter((row) => row.amount > 0);

  // Computed on the server with the same numbers it reports: subtracting two
  // rounded figures in the browser is how the card and the report drift apart.
  const gap = data.invoicesGap;
  /** Debt that is an opening balance: no invoice behind it to age. */
  const openingOnly = data.buckets.find((bucket) => bucket.key === "no_invoice")?.amount ?? 0;

  return (
    <Card section="receivables">
      <SectionHeader
        section="receivables"
        title={labels.receivables.title}
        subtitle={labels.receivables.subtitle}
        action={
          <IntentLink href="/customers" className="text-xs font-medium text-blue-600 hover:underline">
            {labels.common.details} ←
          </IntentLink>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label={labels.receivables.total}
          value={moneyExact(data.total, locale)}
          tone={data.total > 0 ? "warning" : "positive"}
        />
        <Stat label={labels.receivables.customers} value={count(data.customers, locale)} />
        <Stat
          label={labels.receivables.buckets["90+"]}
          value={moneyExact(
            data.buckets.find((bucket) => bucket.key === "90+")?.amount ?? 0,
            locale,
          )}
          tone={(data.buckets.find((bucket) => bucket.key === "90+")?.amount ?? 0) > 0 ? "negative" : "default"}
        />
        <Stat
          label={labels.receivables.openInvoices}
          value={moneyExact(data.openInvoicesTotal, locale)}
          hint={
            gap === 0
              ? undefined
              : openingOnly > 0 && Math.abs(Math.abs(gap) - openingOnly) <= 0.5
                ? `${labels.receivables.noInvoice}: ${moneyExact(openingOnly, locale)}`
                : `${labels.receivables.gapLabel}: ${gap > 0 ? "+" : ""}${moneyExact(gap, locale)}`
          }
        />
      </div>

      <p className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
        {labels.receivables.ledgerNote}
      </p>
      {gap !== 0 &&
        (openingOnly > 0 && Math.abs(Math.abs(gap) - openingOnly) <= 0.5 ? (
          // The whole difference is opening balances: there is no invoice to
          // compare against, so this is an explanation, not a warning. Saying
          // "needs review" here made the page contradict its own clean strip.
          <p className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
            {labels.receivables.openingGapNote.replace("{opening}", moneyExact(openingOnly, locale))}
          </p>
        ) : (
          <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800">
            {labels.receivables.gapWarning.replace("{gap}", `${gap > 0 ? "+" : ""}${moneyExact(gap, locale)}`)}
          </p>
        ))}

      {data.total === 0 ? (
        <p className="text-sm text-slate-400">{labels.receivables.empty}</p>
      ) : (
        <>
          <div className="mb-2 flex h-3 w-full overflow-hidden rounded-full bg-slate-100" dir="ltr">
            {rows.map((row) => (
              <div
                key={row.key}
                className={BUCKET_COLORS[row.key]}
                style={{ width: `${barTotal > 0 ? (row.amount / barTotal) * 100 : 0}%` }}
                title={`${labels.receivables.buckets[row.key]}: ${moneyExact(row.amount, locale)}`}
              />
            ))}
          </div>
          <div className="mb-5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
            {BUCKET_ORDER.map((key) => {
              const amount = data.buckets.find((bucket) => bucket.key === key)?.amount ?? 0;
              return (
                <span key={key} className="inline-flex items-center gap-1.5">
                  <span className={`inline-block h-2 w-2 rounded-full ${BUCKET_COLORS[key]}`} />
                  {labels.receivables.buckets[key]}:{" "}
                  <span className="font-semibold tabular-nums">{money(amount, locale)}</span>
                </span>
              );
            })}
          </div>

          <h3 className="mb-2 text-sm font-semibold text-slate-700">{labels.receivables.topTitle}</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="pb-2 pe-2 text-start font-medium">{labels.receivables.customer}</th>
                  {showCompanyColumn ? (
                    <th className="pb-2 pe-2 text-start font-medium">{labels.cash.company}</th>
                  ) : null}
                  <th className="pb-2 pe-2 text-start font-medium">{labels.receivables.amount}</th>
                  <th className="pb-2 text-start font-medium">{labels.receivables.oldest}</th>
                </tr>
              </thead>
              <tbody>
                {data.top.map((debtor) => (
                  <tr key={`${debtor.customerId}-${debtor.companyId ?? "none"}`} className="border-b border-slate-50 last:border-0">
                    <td className="py-2 pe-2 font-medium text-slate-700">{debtor.name}</td>
                    {showCompanyColumn ? (
                      <td className="py-2 pe-2 text-xs text-slate-500">{debtor.companyName ?? "—"}</td>
                    ) : null}
                    <td className="py-2 pe-2 font-semibold tabular-nums text-slate-800">
                      {moneyExact(debtor.balance, locale)}
                    </td>
                    <td className="py-2 text-xs text-slate-500">
                      {debtor.oldestDays === null ? (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5">{labels.receivables.noInvoice}</span>
                      ) : (
                        `${count(debtor.oldestDays, locale)} ${labels.receivables.days}`
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {Math.abs(gap) > 0.5 ? (
            <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
              {labels.receivables.reconciliation}
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}
