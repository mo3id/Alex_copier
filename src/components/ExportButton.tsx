"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FileSpreadsheet, FileText } from "lucide-react";
import { useI18n } from "@/i18n/context";
import { exportRowsToCsv } from "@/lib/csv";
import { downloadXlsx } from "@/lib/export-xlsx";
import { formatEgyptDateISO } from "@/lib/datetime";

interface ExportButtonProps {
  filename: string;
  /** Sheet name for the .xlsx file; defaults to the filename. */
  sheetName?: string;
  getExport: () => { headers: string[]; rows: string[][] };
  disabled?: boolean;
}

/**
 * One export control for every table: a real .xlsx by default, CSV still one
 * click away for anyone who wants the raw file.
 */
export default function ExportButton({ filename, sheetName, getExport, disabled }: ExportButtonProps) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState<"xlsx" | "csv" | null>(null);
  const [error, setError] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  // Cairo day, so an export just after midnight is not stamped with yesterday.
  const dateTag = formatEgyptDateISO(new Date());

  const run = async (kind: "xlsx" | "csv") => {
    setError("");
    setExporting(kind);
    try {
      const { headers, rows } = getExport();
      if (kind === "xlsx") {
        await downloadXlsx({
          filename: `${filename}-${dateTag}.xlsx`,
          sheetName: sheetName || filename,
          headers,
          rows,
        });
      } else {
        exportRowsToCsv(`${filename}-${dateTag}`, headers, rows);
      }
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(null);
    }
  };

  const busy = exporting !== null;

  return (
    <div className="relative inline-block" ref={wrapRef}>
      <div className="inline-flex overflow-hidden rounded-lg border border-green-600 text-sm font-medium text-green-700">
        <button
          onClick={() => run("xlsx")}
          disabled={disabled || busy}
          title={locale === "ar" ? "تصدير النتائج الحالية إلى ملف Excel" : "Export current results to Excel"}
          className="inline-flex items-center gap-2 px-3 py-2 hover:bg-green-50 disabled:opacity-50"
        >
          <Download size={15} />
          {exporting === "xlsx" ? (locale === "ar" ? "جارٍ التصدير…" : "Exporting…") : t("common.export")}
        </button>
        <button
          onClick={() => setOpen((value) => !value)}
          disabled={disabled || busy}
          aria-label={locale === "ar" ? "خيارات التصدير" : "Export options"}
          aria-expanded={open}
          className="border-s border-green-600 px-2 hover:bg-green-50 disabled:opacity-50"
        >
          <ChevronDown size={15} />
        </button>
      </div>

      {open && (
        <div className="absolute end-0 z-20 mt-1 w-52 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          <button
            onClick={() => run("xlsx")}
            className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-slate-700 hover:bg-slate-50"
          >
            <FileSpreadsheet size={15} className="text-green-600" />
            Excel (.xlsx)
          </button>
          <button
            onClick={() => run("csv")}
            className="flex w-full items-center gap-2 px-3 py-2 text-start text-sm text-slate-700 hover:bg-slate-50"
          >
            <FileText size={15} className="text-slate-500" />
            CSV (.csv)
          </button>
        </div>
      )}

      {error && (
        <p className="absolute end-0 top-full z-20 mt-1 w-64 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
