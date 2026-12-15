"use client";

import { useEffect, useState } from "react";
import { Printer } from "lucide-react";
import { useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";
import { buildPrintTable, estimatePrintPages, printHtmlDocument } from "@/lib/print-document";
import { exportRowsToXlsx, type XlsxColumnType } from "@/lib/xlsx";

/** Above this many rows the print action asks first instead of sending a huge job. */
const CONFIRM_THRESHOLD = 500;

type Rows = { headers: string[]; rows: string[][]; columnTypes?: (XlsxColumnType | undefined)[] };

export default function ReportPrintButton({ title, filename, getRows, disabled }: {
  title: string;
  filename: string;
  getRows: () => Rows;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Rows | null>(null);

  // Escape and a click on the backdrop both dismiss without doing anything:
  // only the buttons inside decide between printing and exporting.
  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPending(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pending]);

  const print = async (data: Rows) => {
    setBusy(true);
    try {
      await printHtmlDocument(buildPrintTable(title, data.headers, data.rows, locale), title);
    } catch {
      toast.error(t("common.printFailed"));
    } finally {
      setBusy(false);
    }
  };

  const download = (data: Rows) => {
    // The same column types the Export button uses, so this file is that file.
    exportRowsToXlsx(filename, data.headers, data.rows, { columnTypes: data.columnTypes });
  };

  const start = async () => {
    const data = getRows();
    if (data.rows.length > CONFIRM_THRESHOLD) {
      setPending(data);
      return;
    }
    await print(data);
  };

  return (
    <>
      <button type="button" disabled={disabled || busy} aria-busy={busy}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        onClick={start}>
        <Printer size={15} /> {t("common.print")}
      </button>

      {pending && (
        <div role="dialog" aria-modal="true" aria-labelledby="report-print-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setPending(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <h2 id="report-print-title" className="text-base font-bold text-slate-900">
              {locale === "en" ? "Large report" : "تقرير كبير"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {locale === "en"
                ? `${pending.rows.length} rows will print, about ${estimatePrintPages(pending.rows.length)} pages. Print them, or download the same rows as Excel?`
                : `${pending.rows.length} صف ستُطبع، أي نحو ${estimatePrintPages(pending.rows.length)} صفحة. هل تريد طباعتها، أم تنزيل نفس الصفوف كملف Excel؟`}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setPending(null)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100">
                {locale === "en" ? "Cancel" : "إلغاء"}
              </button>
              <button type="button" onClick={() => { const data = pending; setPending(null); download(data); }}
                className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                {locale === "en" ? "Download Excel" : "تنزيل Excel"}
              </button>
              <button type="button" onClick={() => { const data = pending; setPending(null); void print(data); }}
                className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700">
                {locale === "en" ? "Print" : "طباعة"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
