"use client";

import { useCallback } from "react";
import { useI18n } from "@/i18n/context";
import ReportView, { type ReportColumn, type ReportSummaryCard } from "@/components/reports/ReportView";
import { moneyFormatter, numberFormatter } from "@/components/reports/format";

interface Row {
  id: string;
  name: string;
  sku: string | null;
  purchasePrice: number;
  stockQty: number;
}

export default function SparePartsListPage() {
  const { t, locale } = useI18n();

  const columns = useCallback(
    (): ReportColumn<Row>[] => [
      { key: "name", header: t("reports.sparePart"), render: (r) => r.name, exportValue: (r) => r.name },
      { key: "sku", header: "SKU", render: (r) => r.sku || "—", exportValue: (r) => r.sku || "", exportType: "text" },
      {
        key: "stockQty",
        header: locale === "ar" ? "الرصيد بالمخزون" : "Stock Qty",
        render: (r) => numberFormatter(r.stockQty, locale),
        exportValue: (r) => r.stockQty,
      },
      {
        key: "purchasePrice",
        header: locale === "ar" ? "سعر الشراء" : "Purchase Price",
        render: (r) => moneyFormatter(r.purchasePrice, locale),
        exportValue: (r) => r.purchasePrice,
      },
    ],
    [t, locale],
  );

  const summary = useCallback(
    (rows: Row[]): ReportSummaryCard[] => {
      const totalStock = rows.reduce((sum, r) => sum + Number(r.stockQty || 0), 0);
      return [
        { label: t("reports.sparePart"), value: numberFormatter(rows.length, locale), accent: "bg-blue-50 text-blue-700" },
        {
          label: locale === "ar" ? "إجمالي الوحدات بالمخزون" : "Total Stock Units",
          value: numberFormatter(totalStock, locale),
          accent: "bg-emerald-50 text-emerald-700",
        },
      ];
    },
    [t, locale],
  );

  return (
    <ReportView<Row>
      section="stock"
      endpoint="/api/reports/spare-parts"
      title={t("reports.sparePartsMatrix")}
      filename="spare-parts-list"
      columns={columns}
      summary={summary}
      refreshDeps={["products", "inventory"]}
      searchPlaceholder={`${t("common.search")} ${t("reports.sparePart")} / SKU...`}
      searchFields={(r) => [r.name, r.sku || ""]}
    />
  );
}
