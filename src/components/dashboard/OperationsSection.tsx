"use client";

import IntentLink from "@/components/IntentLink";
import type { DashboardLabels } from "./labels";
import type { OperationsBlock } from "./types";
import { Card, SectionHeader, Stat, count } from "./ui";

/**
 * Contracts and machines: the part of the old dashboard that was genuinely
 * useful, kept but corrected. "Active contracts" no longer counts the 126 that
 * already ended, and the machine counts are scoped by the machine's own company
 * instead of its product's.
 */
export default function OperationsSection({
  data,
  machines,
  labels,
  locale,
}: {
  data: OperationsBlock;
  machines: Record<string, number>;
  labels: DashboardLabels;
  locale: string | undefined;
}) {
  const machineStats = [
    { key: "RENTED", label: labels.operations.rented },
    { key: "SOLD", label: labels.operations.sold },
    { key: "IN_WAREHOUSE", label: labels.operations.inWarehouse },
    { key: "UNDER_MAINTENANCE", label: labels.operations.underMaintenance },
    { key: "UNDER_INSPECTION", label: labels.operations.underInspection },
    { key: "SCRAPPED", label: labels.operations.scrapped },
  ];

  return (
    <Card section="contracts">
      <SectionHeader
        section="contracts"
        title={labels.operations.title}
        subtitle={labels.operations.subtitle}
        action={
          <IntentLink href="/contracts" className="text-xs font-medium text-blue-600 hover:underline">
            {labels.common.details} ←
          </IntentLink>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label={labels.operations.activeContracts} value={count(data.active, locale)} tone="positive" />
        <Stat
          label={labels.operations.expiredButActive}
          value={count(data.expiredButActive, locale)}
          tone={data.expiredButActive > 0 ? "negative" : "default"}
        />
        <Stat
          label={labels.operations.expiring30}
          value={count(data.expiring30, locale)}
          tone={data.expiring30 > 0 ? "warning" : "default"}
        />
        <Stat label={labels.operations.expiring60} value={count(data.expiring60, locale)} />
        <Stat
          label={labels.operations.openRequests}
          value={count(data.openRequests, locale)}
          tone={data.openRequests > 0 ? "warning" : "default"}
        />
      </div>

      <div className="mt-4">
        <p className="mb-2 text-xs font-medium text-slate-500">{labels.operations.machines}</p>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {machineStats.map((machine) => (
            <div key={machine.key} className="rounded-lg border border-slate-100 bg-slate-50/60 px-2 py-2 text-center">
              <p className="text-[11px] text-slate-500">{machine.label}</p>
              <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-800">
                {count(machines[machine.key] ?? 0, locale)}
              </p>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}
