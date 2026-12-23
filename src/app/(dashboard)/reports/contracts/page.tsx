"use client";

import { useCallback } from "react";
import { useI18n } from "@/i18n/context";
import ReportView, { type ReportColumn, type ReportSummaryCard } from "@/components/reports/ReportView";
import { moneyFormatter, numberFormatter, statusClass, statusText } from "@/components/reports/format";

interface Row {
  id: string;
  contractNumber: string;
  customer: string;
  company: string | null;
  contractType: string;
  value: number;
  status: string;
  visitsCount: number;
  estimatedProfit: number;
  marginRate: number;
  valueRecorded: boolean;
}

const CONTRACT_TYPES = [
  "MAINTENANCE_ONLY",
  "MAINTENANCE_AND_PARTS",
  "MAINTENANCE_AND_PRINTING",
  "RENTAL",
  "VISIT",
  "ARCHIVE",
  "WARRANTY",
  "CONTRACT_REQUIRED",
  "PENDING",
];

function contractTypeText(t: (key: string) => string, type: string): string {
  const key = `reports.contractTypes.${type}`;
  const label = t(key);
  return label === key ? type : label;
}

export default function ContractProfitabilityPage() {
  const { t, locale } = useI18n();

  const columns = useCallback(
(): ReportColumn<Row>[] => [
      { key: "contractNumber", header: t("reports.contractNumber"), render: (r) => r.contractNumber, exportValue: (r) => r.contractNumber },
      { key: "customer", header: t("reports.customer"), render: (r) => r.customer, exportValue: (r) => r.customer },
      { key: "company", header: t("common.company"), render: (r) => r.company || "—", exportValue: (r) => r.company || "" },
      { key: "contractType", header: t("reports.type"), render: (r) => contractTypeText(t, r.contractType), exportValue: (r) => contractTypeText(t, r.contractType) },
      {
        key: "value",
        header: t("reports.value"),
        align: "end",
        // 1,664 contracts carry no value at all. A row of zeros reads as "this
        // contract earns nothing"; the truth is that nobody entered the value.
        render: (r) =>
          r.valueRecorded ? (
            moneyFormatter(r.value, locale)
          ) : (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
              {t("reports.valueNotRecorded")}
            </span>
          ),
        exportValue: (r) => (r.valueRecorded ? r.value : t("reports.valueNotRecorded")),
      },
      {
        key: "estimatedProfit",
        header: t("reports.estimatedMargin"),
        align: "end",
        render: (r) => (r.valueRecorded ? moneyFormatter(r.estimatedProfit, locale) : "—"),
        exportValue: (r) => (r.valueRecorded ? r.estimatedProfit : ""),
      },
      {
        key: "margin",
        header: t("reports.estimatedMarginRate"),
        align: "end",
        render: (r) => (r.value > 0 ? `${numberFormatter((r.estimatedProfit / r.value) * 100, locale)}%` : "—"),
        exportValue: (r) => (r.value > 0 ? `${((r.estimatedProfit / r.value) * 100).toFixed(1)}%` : ""),
      },
      { key: "visitsCount", header: t("reports.visitsCount"), align: "end", render: (r) => numberFormatter(r.visitsCount, locale), exportValue: (r) => r.visitsCount },
      {
        key: "status",
        header: t("reports.status"),
        render: (r) => <span className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass(r.status)}`}>{statusText(t, r.status)}</span>,
        exportValue: (r) => statusText(t, r.status),
      },
    ],
    [t, locale],
  );

  const summary = useCallback(
    (rows: Row[]): ReportSummaryCard[] => {
      const totalValue = rows.reduce((sum, r) => sum + r.value, 0);
      const totalProfit = rows.reduce((sum, r) => sum + r.estimatedProfit, 0);
      const unrecorded = rows.filter((r) => !r.valueRecorded).length;
      return [
        { label: t("reports.totalContracts"), value: numberFormatter(rows.length, locale), accent: "bg-blue-50 text-blue-700" },
        { label: t("reports.totalContractValue"), value: moneyFormatter(totalValue, locale), accent: "bg-sky-50 text-sky-700" },
        { label: t("reports.estimatedMargin"), value: moneyFormatter(totalProfit, locale), accent: "bg-emerald-50 text-emerald-700" },
        {
          label: t("reports.estimatedMarginRate"),
          value: totalValue > 0 ? `${numberFormatter((totalProfit / totalValue) * 100, locale)}%` : "—",
          accent: "bg-violet-50 text-violet-700",
        },
        {
          label: t("reports.unrecordedContracts"),
          value: numberFormatter(unrecorded, locale),
          accent: "bg-amber-50 text-amber-700",
        },
      ];
    },
    [t, locale],
  );

  return (
    <ReportView<Row>
      section="contracts"
      endpoint="/api/reports/contracts"
      title={t("reports.contractProfitability")}
      filename="contract-profitability"
      note={t("reports.estimatedMarginNote")}
      columns={columns}
      summary={summary}
      refreshDeps={["contracts"]}
      searchPlaceholder={`${t("common.search")} ${t("reports.contractProfitability")}...`}
      searchFields={(r) => [r.contractNumber, r.customer, r.contractType, r.status]}
      filterOf={(r) => ({ type: r.contractType, status: r.status })}
      filters={[
        {
          key: "type",
          label: t("reports.type"),
          options: CONTRACT_TYPES.map((value) => ({ value, label: value })),
        },
        {
          key: "status",
          label: t("reports.status"),
          options: ["ACTIVE", "EXPIRED", "TERMINATED", "SUSPENDED"].map((value) => ({ value, label: value })),
        },
      ]}
    />
  );
}
