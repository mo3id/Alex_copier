"use client";

import type { DashboardLabels } from "./labels";
import type { TopBlock } from "./types";
import { count, money, moneyExact } from "./ui";
import { ICON_STROKE, SECTION_THEME, TOP_TILE_SECTION } from "@/components/design/sections";

/**
 * The six numbers a manager reads before anything else.
 *
 * Every figure arrives finished from the server (`top` in GET /api/dashboard):
 * the strip formats and colours, it does not add, subtract or divide. That is
 * the rule for the whole page — a number the reader acts on is computed once,
 * in one place, and every screen showing it shows the same value.
 */
export default function TopStrip({
  data,
  labels,
  locale,
  show,
}: {
  data: TopBlock;
  labels: DashboardLabels;
  locale: string | undefined;
  show: { cash: boolean; receivables: boolean; payable: boolean; sales: boolean };
}) {
  const tiles: {
    key: string;
    label: string;
    value: string;
    hint?: string;
    tone: "default" | "positive" | "negative" | "warning";
    visible: boolean;
  }[] = [
    {
      key: "cash",
      label: labels.top.cashAvailable,
      value: money(data.cashAvailable, locale),
      hint: `${labels.cash.total}: ${money(data.cashTotal, locale)}`,
      tone: data.cashAvailable < 0 ? "negative" : "positive",
      visible: show.cash,
    },
    {
      key: "today",
      label: labels.top.todayNet,
      value: money(data.todayNet, locale),
      hint: `${labels.top.todayIn} ${money(data.todayIn, locale)} · ${labels.top.todayOut} ${money(
        data.todayOut,
        locale,
      )}`,
      tone: data.todayNet < 0 ? "negative" : data.todayNet > 0 ? "positive" : "default",
      visible: show.cash,
    },
    {
      key: "receivable",
      label: labels.top.receivable,
      value: moneyExact(data.receivableTotal, locale),
      hint:
        data.receivableOverdue30Customers > 0
          ? `${labels.top.receivableHint}: ${moneyExact(data.receivableOverdue30, locale)} · ${count(
              data.receivableOverdue30Customers,
              locale,
            )} ${labels.top.customers}`
          : undefined,
      tone: data.receivableTotal > 0 ? "warning" : "positive",
      visible: show.receivables,
    },
    {
      key: "payable",
      label: labels.top.payable,
      value: moneyExact(data.payableTotal + data.payrollDue, locale),
      hint: `${labels.top.payableHint}${data.payableIsComplete ? "" : " · ⚠"}`,
      tone: data.payableTotal + data.payrollDue > 0 ? "warning" : "default",
      visible: show.payable,
    },
    {
      key: "profit",
      label: labels.top.monthProfit,
      value: money(data.monthProfit, locale),
      hint: `${labels.top.profitHint}`,
      tone: data.monthProfit < 0 ? "negative" : data.monthProfit > 0 ? "positive" : "default",
      visible: show.sales,
    },
    {
      key: "discrepancies",
      label: labels.top.discrepancies,
      value: data.discrepancies.count > 0 ? count(data.discrepancies.count, locale) : "0",
      hint: data.discrepancies.count > 0 ? moneyExact(data.discrepancies.amount, locale) : labels.top.clean,
      tone: data.discrepancies.count > 0 ? "negative" : "positive",
      visible: true,
    },
  ];

  const visible = tiles.filter((tile) => tile.visible);

  return (
    <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
      {visible.map((tile) => {
        const toneClass =
          tile.tone === "positive"
            ? "text-emerald-800"
            : tile.tone === "negative"
              ? "text-rose-800"
              : tile.tone === "warning"
                ? "text-amber-800"
                : "text-slate-900";
        // A tile wears the colour of the section it summarises: the cash tiles
        // are the treasury's green, what we are owed is the receivables' amber,
        // what we owe is the suppliers' rose. Same meaning, same colour.
        const theme = SECTION_THEME[TOP_TILE_SECTION[tile.key] ?? "discrepancies"];
        const Icon = theme.icon;
        return (
          <div
            key={tile.key}
            className={`rounded-2xl border px-4 py-3 shadow-sm ${theme.border} ${theme.surface}`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-semibold text-slate-600">{tile.label}</p>
              <Icon className={`h-4 w-4 ${theme.accent}`} strokeWidth={ICON_STROKE} aria-hidden />
            </div>
            <p className={`mt-1 text-xl font-bold tabular-nums ${toneClass}`}>{tile.value}</p>
            {tile.hint ? (
              <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{tile.hint}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
