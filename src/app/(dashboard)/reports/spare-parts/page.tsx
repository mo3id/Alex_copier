"use client";

import { useCallback } from "react";
import { useI18n } from "@/i18n/context";
import ReportView, { type ReportColumn, type ReportSummaryCard } from "@/components/reports/ReportView";
import { numberFormatter } from "@/components/reports/format";

interface Row {
  id: string;
  name: string;
}

/**
 * Spare parts, by name only.
 *
 * The compatibility matrix that used to live here was never asked for by the
 * client, so the column, its filters and its "no compatibility recorded" cells
 * are gone. The compatibility table and any rows already in it are untouched;
 * this screen just does not show them.
 */
export default function SparePartsListPage() {
  const { t, locale } = useI18n();

  const columns = useCallback(
    (): ReportColumn<Row>[] => [
      { key: "name", header: t("reports.sparePart"), render: (r) => r.name, exportValue: (r) => r.name },
    ],
    [t],
  );

  const summary = useCallback(
    (rows: Row[]): ReportSummaryCard[] => [
      { label: t("reports.sparePart"), value: numberFormatter(rows.length, locale), accent: "bg-blue-50 text-blue-700" },
    ],
    [t, locale],
  );

  return (
    <ReportView<Row>
      endpoint="/api/reports/spare-parts"
      title={t("reports.sparePartsMatrix")}
      filename="spare-parts-matrix"
      columns={columns}
      summary={summary}
      refreshDeps={["products"]}
      searchPlaceholder={`${t("common.search")} ${t("reports.sparePart")}...`}
      searchFields={(r) => [r.name]}
    />
  );
}
