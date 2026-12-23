"use client";

import type { DashboardLabels } from "./labels";
import type { FlowBlock } from "./types";
import { Card, SectionHeader, money, moneyExact } from "./ui";

/**
 * Where the cash came from, and what it went on.
 *
 * Two columns, each a list of named sources with their share. The share is part
 * of the payload: the browser draws the bar, it does not work out the
 * percentage. Transfers between our own boxes never appear here — they move
 * money inside the group, they do not bring it in or send it out.
 */
export default function FlowSection({
  data,
  labels,
  locale,
}: {
  data: FlowBlock;
  labels: DashboardLabels;
  locale: string | undefined;
}) {
  const columns: { key: "in" | "out"; title: string; rows: FlowBlock["in"]; tone: string; bar: string }[] = [
    { key: "in", title: labels.flow.in, rows: data.in, tone: "text-emerald-800", bar: "bg-emerald-400" },
    { key: "out", title: labels.flow.out, rows: data.out, tone: "text-rose-800", bar: "bg-rose-400" },
  ];

  const total = (rows: FlowBlock["in"]) => rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <Card section="cash">
      <SectionHeader section="cash" title={labels.flow.title} subtitle={labels.flow.subtitle} />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        {columns.map((column) => (
          <div key={column.key}>
            <div className="mb-2 flex items-baseline justify-between gap-2">
              <p className="text-xs font-semibold text-slate-700">{column.title}</p>
              <p className={`text-sm font-bold tabular-nums ${column.tone}`}>
                {money(total(column.rows), locale)}
              </p>
            </div>
            {column.rows.length === 0 ? (
              <p className="text-[11px] text-slate-400">{labels.common.noData}</p>
            ) : (
              <ul className="space-y-1.5">
                {column.rows.map((row) => (
                  <li key={row.key}>
                    <div className="flex items-baseline justify-between gap-2 text-[11px]">
                      <span className="text-slate-600">{labels.flow.parties[row.key] ?? row.key}</span>
                      <span className="font-semibold tabular-nums text-slate-800">
                        {moneyExact(row.amount, locale)}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/70">
                      <div className={column.bar} style={{ width: `${row.pct}%`, height: "100%" }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}
