"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { DashboardAlertRow } from "./types";
import { Card, SectionHeader, count, moneyExact } from "./ui";

/**
 * Alerts in the order of what they cost.
 *
 * The old list was sorted by severity only, so four negative stock rows sat
 * above a 99k hole in the treasury. Money first; severity breaks ties.
 */
export default function AlertsSection({
  alerts,
  labels,
  locale,
}: {
  alerts: DashboardAlertRow[];
  labels: DashboardLabels;
  locale: string | undefined;
}) {
  return (
    <Card section="alerts">
      <SectionHeader section="alerts" title={labels.alerts.title} />
      {alerts.length === 0 ? (
        <p className="text-sm text-slate-400">{labels.alerts.empty}</p>
      ) : (
        <ul className="space-y-2">
          {alerts.map((alert) => {
            const high = alert.severity === "HIGH";
            return (
              <li key={alert.kind}>
                <IntentLink
                  href={alert.href}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-sm transition hover:brightness-95 ${
                    high
                      ? "border-rose-200 bg-rose-50 text-rose-800"
                      : "border-amber-200 bg-amber-50 text-amber-800"
                  }`}
                >
                  <span>
                    <span className="font-medium">
                      {labels.alerts.kinds[alert.kind] ?? alert.kind} ({count(alert.count, locale)})
                    </span>
                    {labels.alerts.notes[alert.kind] ? (
                      <span className="mt-0.5 block text-[10.5px] font-normal opacity-80">
                        {labels.alerts.notes[alert.kind]}
                      </span>
                    ) : null}
                  </span>
                  {typeof alert.amount === "number" && alert.amount > 0 ? (
                    <span className="font-bold tabular-nums">{moneyExact(alert.amount, locale)}</span>
                  ) : null}
                </IntentLink>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
