"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { useI18n } from "@/i18n/context";
import { exportRowsToCsv } from "@/lib/csv";

interface ExportButtonProps {
  filename: string;
  // A page that lists rows from the server hands back a promise: the export has
  // to walk every matching page, not just the one on screen.
  getExport: () => { headers: string[]; rows: string[][] } | Promise<{ headers: string[]; rows: string[][] }>;
  disabled?: boolean;
}

export default function ExportButton({ filename, getExport, disabled }: ExportButtonProps) {
  const { t, locale } = useI18n();
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    try {
      setExporting(true);
      const { headers, rows } = await getExport();
      const dateTag = new Date().toISOString().slice(0, 10);
      exportRowsToCsv(`${filename}-${dateTag}`, headers, rows);
    } catch {
      // The page reports the failure; the button just stops spinning.
    } finally {
      setExporting(false);
    }
  };

  return (
    <button
      onClick={handleExport}
      disabled={disabled || exporting}
      title={locale === "ar" ? "تصدير النتائج الحالية إلى CSV (يفتح في Excel)" : "Export current results to CSV"}
      className="border border-green-600 text-green-700 hover:bg-green-50 disabled:opacity-50 px-3 py-2 rounded-lg text-sm font-medium inline-flex items-center gap-2"
    >
      <Download size={15} />
      {t("common.export")}
    </button>
  );
}
