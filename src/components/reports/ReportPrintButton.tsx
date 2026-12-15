"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { useToast } from "@/components/UIProvider";
import { useI18n } from "@/i18n/context";
import { buildPrintTable, printHtmlDocument } from "@/lib/print-document";

export default function ReportPrintButton({ title, getRows, disabled }: {
  title: string;
  getRows: () => { headers: string[]; rows: string[][] };
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" disabled={disabled || busy} aria-busy={busy}
      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        try {
          const { headers, rows } = getRows();
          await printHtmlDocument(buildPrintTable(title, headers, rows, locale), title);
        } catch {
          toast.error(t("common.printFailed"));
        } finally {
          setBusy(false);
        }
      }}>
      <Printer size={15} /> {t("common.print")}
    </button>
  );
}
