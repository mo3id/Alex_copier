"use client";

import { useEffect, useRef, useState } from "react";
import { Printer } from "lucide-react";
import { useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";
import { buildPrintTable, estimatePrintPages, printHtmlDocument, type PrintMetaField } from "@/lib/print-document";
import { exportRowsToXlsx, type XlsxColumnType } from "@/lib/xlsx";
import { usePermissions } from "@/components/PermissionsProvider";
import type { Page } from "@/lib/permissions";

/** Above this many rows the print action asks first instead of sending a huge job. */
const CONFIRM_THRESHOLD = 500;

type Rows = { headers: string[]; rows: string[][]; columnTypes?: (XlsxColumnType | undefined)[]; meta?: PrintMetaField[] };

export default function ReportPrintButton({ page, title, filename, getRows, getExportRows, disabled }: {
  /** The RBAC page key whose `print` action gates this button. */
  page?: Page;
  title: string;
  filename: string;
  /** A paged screen hands back a promise: the sheet holds every filtered row. */
  getRows: () => Rows | Promise<Rows>;
  /** The workbook keeps real numbers; the printed sheet keeps the formatted text. */
  getExportRows?: () => Rows | Promise<Rows>;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { canAct } = usePermissions();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Rows | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const printRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasBusy = useRef(false);

  // Escape and a click on the backdrop both dismiss without doing anything:
  // only the buttons inside decide between printing and exporting.
  useEffect(() => {
    if (!pending) return;
    // Land on the primary action, and keep Tab inside the dialog until it closes.
    printRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPending(null);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>("button");
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      // Focus can land on the page behind (clicking the heading or the backdrop
      // text leaves body active), so pull it back before the wrap checks.
      if (!dialogRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      // Closing returns the caret to the button that opened the dialog.
      triggerRef.current?.focus();
    };
  }, [pending]);

  // The trigger is disabled while printing, so it cannot take focus during the
  // close; restore it once the button is enabled again.
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      return;
    }
    if (!wasBusy.current) return;
    wasBusy.current = false;
    const frame = window.requestAnimationFrame(() => triggerRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [busy]);

  const print = async (data: Rows) => {
    setBusy(true);
    try {
      // Every column the screen shows, in the same order: a report sheet is the
      // report, not a summary of it.
      await printHtmlDocument(
        buildPrintTable(title, data.headers, data.rows, locale, data.meta, { keepAllColumns: true }),
        title,
      );
    } catch {
      toast.error(t("common.printFailed"));
    } finally {
      setBusy(false);
    }
  };

  const download = async (data: Rows) => {
    // A workbook needs numbers it can sum, so the export rows are used when the
    // screen provides them; the printed sheet keeps the formatted figures.
    const source = getExportRows ? await getExportRows() : data;
    exportRowsToXlsx(filename, source.headers, source.rows, { columnTypes: source.columnTypes });
  };

  // Printing is a permission like any other document action: a role without it
  // sees no button at all rather than a button that fails on click.
  if (page && !canAct(page, "print")) return null;

  const start = async () => {
    const data = await getRows();
    if (data.rows.length > CONFIRM_THRESHOLD) {
      setPending(data);
      return;
    }
    await print(data);
  };

  return (
    <>
      <button ref={triggerRef} type="button" disabled={disabled || busy} aria-busy={busy}
        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        onClick={start}>
        <Printer size={15} /> {t("common.print")}
      </button>

      {pending && (
        <div role="dialog" aria-modal="true" aria-labelledby="report-print-title"
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-4"
          onClick={() => setPending(null)}>
          <div ref={dialogRef} className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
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
              <button ref={printRef} type="button" onClick={() => { const data = pending; setPending(null); void print(data); }}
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
