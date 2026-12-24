"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { CashBlock } from "./types";
import { Card, SectionHeader, Stat, count, money, moneyExact } from "./ui";

/**
 * The money question the dashboard never answered: how much cash is there right
 * now, where is it, and what moved. A negative treasury is stated in red at the
 * top of the card instead of being left for the reader to notice.
 */
export default function CashSection({
  data,
  labels,
  locale,
  periodLabel,
}: {
  data: CashBlock;
  labels: DashboardLabels;
  locale: string | undefined;
  periodLabel: string;
}) {
  return (
    <Card section="cash">
      <SectionHeader
        section="cash"
        title={labels.cash.title}
        subtitle={labels.cash.subtitle}
        action={
          <IntentLink href="/treasury" className="text-xs font-medium text-blue-600 hover:underline">
            {labels.cash.details} ←
          </IntentLink>
        }
      />

      {data.negative.length > 0 && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3">
          <p className="text-sm font-semibold text-rose-800">
            {labels.cash.negativeTitle} ({count(data.negative.length, locale)}) —{" "}
            {moneyExact(data.negativeTotal, locale)}
          </p>
          <p className="mt-1 text-xs text-rose-700">{labels.cash.negativeBody}</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-rose-700">
            {data.negative.map((treasury) => (
              <li key={treasury.id}>
                {treasury.name}: <span className="font-semibold tabular-nums">{moneyExact(treasury.balance, locale)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat
          label={labels.cash.total}
          value={money(data.total, locale)}
          tone={data.total < 0 ? "negative" : "positive"}
          hint={labels.cash.totalHint}
        />
        <Stat label={`${labels.cash.in} · ${periodLabel}`} value={money(data.in, locale)} tone="positive" />
        <Stat label={`${labels.cash.out} · ${periodLabel}`} value={money(data.out, locale)} tone="negative" />
        <Stat
          label={labels.cash.net}
          value={money(data.net, locale)}
          tone={data.net < 0 ? "negative" : "positive"}
          hint={`${count(data.count, locale)} ${labels.cash.movements}`}
        />
        <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
          <p className="text-[11px] font-medium text-slate-500">{labels.cash.today}</p>
          {data.todayCount === 0 ? (
            <p className="mt-1 text-sm text-slate-400">{labels.cash.todayEmpty}</p>
          ) : (
            <div className="mt-1 space-y-0.5">
              <p className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-slate-500">{labels.cash.todayIn}</span>
                <span className="font-bold tabular-nums text-emerald-700">{money(data.todayIn, locale)}</span>
              </p>
              <p className="flex items-baseline justify-between gap-2 text-sm">
                <span className="text-slate-500">{labels.cash.todayOut}</span>
                <span className="font-bold tabular-nums text-rose-700">{money(data.todayOut, locale)}</span>
              </p>
            </div>
          )}
          <p className="mt-0.5 text-[11px] text-slate-400">
            {count(data.todayCount, locale)} {labels.cash.movements}
          </p>
        </div>
      </div>

      {/* The cards above count live money. Whoever wants the gross figure gets
          it named as gross, with the reversed share spelled out, so the same
          number never appears twice under two labels. */}
      {data.gross &&
        (data.reversed?.in ||
          data.reversed?.out ||
          data.gross.in !== data.in ||
          data.gross.out !== data.out) && (
          <div className="mb-4 rounded-xl border border-amber-100 bg-amber-50/60 px-3 py-2 text-[11px] text-amber-900">
            <p className="font-semibold">
              {labels.cash.grossLine}: {labels.cash.in} <span className="tabular-nums">{money(data.gross.in, locale)}</span> ·{" "}
              {labels.cash.out} <span className="tabular-nums">{money(data.gross.out, locale)}</span>
              {typeof data.gross.todayIn === "number" && (
                <>
                  {" — "}
                  {labels.cash.todayIn} <span className="tabular-nums">{money(data.gross.todayIn, locale)}</span> ·{" "}
                  {labels.cash.todayOut} <span className="tabular-nums">{money(data.gross.todayOut, locale)}</span>
                </>
              )}
            </p>
            <p className="mt-0.5">{labels.cash.reversedNote}</p>
          </div>
        )}

      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2 text-[11px] text-slate-600">
        <span>
          {labels.cash.transfers}:{" "}
          <span className="font-semibold tabular-nums">{money(data.transfers.amount, locale)}</span>{" "}
          ({count(data.transfers.count, locale)})
        </span>
        <span>
          {labels.cash.pending}:{" "}
          <span className="font-semibold tabular-nums">{money(data.pendingSettlements.amount, locale)}</span>{" "}
          ({count(data.pendingSettlements.count, locale)})
        </span>
        <span>
          {labels.cash.sharedTotal}:{" "}
          <span className="font-semibold tabular-nums">{money(data.sharedTotal, locale)}</span>
        </span>
      </div>

      {data.treasuries.length === 0 ? (
        <p className="text-sm text-slate-400">{labels.cash.empty}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.treasuries.map((treasury) => {
            const negative = treasury.balance < 0;
            return (
              <div
                key={treasury.id}
                className={`rounded-xl border px-3 py-2.5 ${
                  negative ? "border-rose-200 bg-rose-50/60" : "border-slate-200 bg-white"
                }`}
              >
                <p className="truncate text-xs font-medium text-slate-600" title={treasury.name}>
                  {treasury.name}
                </p>
                <p
                  className={`mt-1 text-base font-bold tabular-nums ${
                    negative ? "text-rose-700" : "text-slate-800"
                  }`}
                >
                  {moneyExact(treasury.balance, locale)}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-400">
                  {treasury.companyName ?? labels.cash.shared}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
