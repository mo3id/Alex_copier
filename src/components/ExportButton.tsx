"use client";

import { useState } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { Download, Loader2 } from "lucide-react";
import { useI18n } from "@/i18n/context";
import { useToast } from "@/components/UIProvider";
import { exportRowsToXlsx, type XlsxColumnType } from "@/lib/xlsx";

export interface ExportPayload {
  headers: string[];
  rows: string[][];
  /** Per-column cell types; defaults to text for every column. */
  columnTypes?: (XlsxColumnType | undefined)[];
  /** Worksheet name; defaults to the export filename. */
  sheetName?: string;
  hasTotalsRow?: boolean;
}

interface ExportButtonProps {
  filename: string;
  // A page that lists rows from the server hands back a promise: the export has
  // to walk every matching page, not just the one on screen.
  getExport: () => ExportPayload | Promise<ExportPayload>;
  disabled?: boolean;
  /** Per-column cell types, when the page knows its columns are dates or amounts. */
  columnTypes?: (XlsxColumnType | undefined)[];
}

export default function ExportButton({ filename, getExport, disabled, columnTypes }: ExportButtonProps) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    // A long export walks every page and can take half a minute. Say so at the
    // click, so the button does not look dead while it works.
    toast.info(
      locale === "ar"
        ? "جارٍ تجهيز الملف… التصدير الكامل بياخد لحد نصف دقيقة."
        : "Preparing the file… a full export can take up to half a minute.",
    );
    try {
      const payload = await getExport();
      // An empty table used to be a dead button: the click did nothing at all.
      // Say why, in the page's own language, instead of staying silent.
      if (!payload.rows.length) {
        toast.info(t("common.nothingToExport"));
        return;
      }
      const dateTag = new Date().toISOString().slice(0, 10);
      exportRowsToXlsx(`${filename}-${dateTag}`, payload.headers, payload.rows, {
        columnTypes: payload.columnTypes ?? columnTypes,
        sheetName: payload.sheetName ?? filename,
        hasTotalsRow: payload.hasTotalsRow,
      });
      toast.success(
        locale === "ar"
          ? `تم تصدير ${formatNumberAr(payload.rows.length)} صف إلى الملف`
          : `Exported ${formatNumberAr(payload.rows.length)} rows`,
      );
    } catch {
      // The page used to swallow this: the user clicked and nothing happened.
      // Say so instead, in the page's own language.
      toast.error(t("common.exportFailed"));
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      onClick={handleExport}
      // Styled as inactive when the page has no rows, but still clickable so the
      // reason is explained rather than swallowed.
      aria-disabled={disabled || exporting}
      aria-busy={exporting}
      title={locale === "ar" ? "تصدير النتائج الحالية إلى ملف إكسل" : "Export current results to Excel"}
      className="border border-green-600 text-green-700 hover:bg-green-50 disabled:opacity-50 px-3 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-2"
    >
      {exporting ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
      {exporting ? t("common.exporting") : t("common.export")}
    </button>
  );
}
