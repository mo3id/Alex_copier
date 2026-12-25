"use client";

import { useCallback, useState } from "react";
import { useConfirm, useToast } from "@/components/UIProvider";
import { notifyDataChanged } from "@/lib/data-events";
import { apiErrorMessage } from "@/lib/api-client";
import { useI18n } from "@/i18n/context";
import ReportView, { type ReportColumn, type ReportSummaryCard } from "@/components/reports/ReportView";
import { numberFormatter } from "@/components/reports/format";

interface Row {
  id: string;
  productId: string;
  productName: string;
  sku: string | null;
  warehouseId: string;
  warehouseName: string;
  companyId: string;
  companyName: string;
  quantity: number;
  unitCost: number;
  value: number;
  reason: "no-cost" | "no-entry" | "no-movement";
  /** The product is archived or gone: the row names something nobody can sell. */
  productArchived: boolean;
}

/**
 * Stock that exists with nothing on the books behind it (ت22).
 *
 * The report is a list, not a repair: it names the item, the quantity and the
 * reason, and leaves the decision to the accountant. The owner of the company
 * that this was found in chose to wait for its opening data, so nothing here
 * posts anything on his behalf.
 */
export default function StockWithoutValueReportPage() {
  const { t, locale } = useI18n();
  const ar = locale !== "en";
  const confirmAction = useConfirm();
  const toast = useToast();
  const [posting, setPosting] = useState<string | null>(null);

  /**
   * Post the missing value of one row, from where the problem is shown.
   *
   * The report used to name the item and leave the accountant to find the
   * opening-balances screen himself. The button posts the same supplementary
   * entry (inventory debited, 3900 credited) for this product only, and the
   * entry carries the product as its reference, so pressing it twice posts
   * nothing the second time.
   */
  const postRow = async (row: Row) => {
    if (row.reason !== "no-entry" || row.value <= 0) return;
    const confirmed = await confirmAction({
      title: t("ui.postUnpostedStockTitle"),
      message: t("ui.postUnpostedStockRowConfirm", {
        p1: row.productName,
        p2: t("ui.p1Egp", { p1: numberFormatter(row.value, locale) }),
      }),
      confirmLabel: t("ui.postUnpostedStockValue", { p1: t("ui.p1Egp", { p1: numberFormatter(row.value, locale) }) }),
      dismissOnBackdrop: false,
    });
    if (!confirmed) return;
    setPosting(row.productId);
    try {
      const res = await fetch("/api/opening-balances/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: row.companyId, productIds: [row.productId] }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(apiErrorMessage(data, t));
        return;
      }
      if (Number(data?.posted ?? 0) === 0) toast.info(data?.message ?? t("ui.nothingLeftToPost"));
      else toast.success(String(data?.message ?? ""));
      notifyDataChanged(["inventory", "products"]);
    } catch {
      toast.error(t("ui.couldNotPostTheOpeningStock"));
    } finally {
      setPosting(null);
    }
  };

  const reasonLabel = (reason: Row["reason"]) => {
    if (reason === "no-cost") return ar ? "الصنف مالوش سعر تكلفة" : "The item has no cost price";
    if (reason === "no-entry") return ar ? "الكمية دخلت من غير قيد" : "The quantity arrived with no entry";
    return ar ? "كمية على الرف من غير حركة" : "Stock with no movement";
  };

  const columns = useCallback(
    (): ReportColumn<Row>[] => [
      {
        key: "product",
        header: t("reports.sparePart"),
        // A row waiting for its opening entry and a row nobody can sell are two
        // different problems: the second is an archived product whose stock no
        // product screen shows, so the row says which one it is.
        render: (r) =>
          r.productArchived ? (
            <span className="inline-flex flex-wrap items-center gap-1">
              {r.productName}
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                {ar ? "صنف مؤرشف — مش في الكتالوج" : "Archived — not in the catalogue"}
              </span>
            </span>
          ) : (
            r.productName
          ),
        exportValue: (r) => (r.productArchived ? `${r.productName} (مؤرشف)` : r.productName),
      },
      { key: "sku", header: "SKU", render: (r) => r.sku || "—", exportValue: (r) => r.sku || "", exportType: "text" },
      { key: "company", header: t("navigation.companies"), render: (r) => r.companyName, exportValue: (r) => r.companyName },
      { key: "warehouse", header: t("inventory.warehouse"), render: (r) => r.warehouseName, exportValue: (r) => r.warehouseName },
      {
        key: "quantity",
        header: t("inventory.quantity"),
        align: "end",
        render: (r) => numberFormatter(r.quantity, locale),
        exportValue: (r) => r.quantity,
      },
      {
        key: "unitCost",
        header: t("inventory.purchasePrice"),
        align: "end",
        render: (r) => (r.unitCost > 0 ? numberFormatter(r.unitCost, locale) : "—"),
        exportValue: (r) => r.unitCost,
      },
      {
        key: "value",
        header: t("inventory.stockValue"),
        align: "end",
        render: (r) => t("ui.p1Egp", { p1: numberFormatter(r.value, locale) }),
        exportValue: (r) => r.value,
      },
      {
        key: "action",
        header: ar ? "الإجراء" : "Action",
        render: (r) =>
          r.reason === "no-entry" && r.value > 0 ? (
            <button
              type="button"
              onClick={() => void postRow(r)}
              disabled={posting === r.productId}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {posting === r.productId ? t("common.loading") : ar ? "رحّل قيمته" : "Post its value"}
            </button>
          ) : (
            <span className="text-xs text-slate-400">—</span>
          ),
        exportValue: () => "",
        exportType: "text",
      },
      {
        key: "reason",
        header: ar ? "السبب" : "Reason",
        render: (r) => (
          <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 ring-1 ring-amber-300">
            {reasonLabel(r.reason)}
          </span>
        ),
        exportValue: (r) => reasonLabel(r.reason),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, locale, ar],
  );

  const summary = useCallback(
    (rows: Row[]): ReportSummaryCard[] => [
      {
        label: ar ? "أصناف بلا قيمة دفترية" : "Items with no book value",
        value: numberFormatter(rows.length, locale),
        accent: "bg-amber-50 text-amber-700",
      },
      {
        label: ar ? "قيمة الكميات على الرف" : "Value sitting on the shelves",
        value: t("ui.p1Egp", { p1: numberFormatter(rows.reduce((sum, r) => sum + r.value, 0), locale) }),
        accent: "bg-rose-50 text-rose-700",
      },
    ],
    [ar, locale, t],
  );

  return (
    <div className="space-y-4">
      <ReportView<Row>
      section="stock"
        endpoint="/api/reports/stock-without-value"
        title={ar ? "مخزون من غير قيمة دفترية" : "Stock without book value"}
        filename="stock-without-value"
        columns={columns}
        summary={summary}
        refreshDeps={["inventory", "products", "purchases"]}
        searchPlaceholder={`${t("common.search")} ${t("reports.sparePart")} / SKU...`}
        searchFields={(r) => [r.productName, r.sku, r.warehouseName, r.companyName]}
      />
      <p className="text-xs leading-6 text-slate-500">
        {ar
          ? "التقرير بيعرض الكميات اللي على الرف ومفيش وراها قيمة في الدفاتر: صنف من غير سعر تكلفة، أو كمية دخلت بحركة من غير قيد، أو كمية من غير أي حركة. مفيش أي حاجة بتترحّل من هنا — التصحيح بيتم من شاشة الأرصدة الافتتاحية أو بفاتورة شراء."
          : "This report lists quantities on the shelves with nothing behind them in the books: an item with no cost price, a quantity that arrived through a movement no entry covers, or stock with no movement at all. Nothing is posted from here: the correction belongs to the opening-balances screen or a purchase invoice."}
      </p>
    </div>
  );
}
