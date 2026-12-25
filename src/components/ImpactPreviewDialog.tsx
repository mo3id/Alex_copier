"use client";

import FormModal from "@/components/FormModal";
import { useI18n } from "@/i18n/context";
import { formatNumberAr } from "@/lib/format-number";

/**
 * What a save is about to do, before it does it.
 *
 * The system moves money: a voucher moves cash, an invoice moves stock and a
 * customer's balance, a return puts both back. Every one of those is now shown
 * as numbers before the button is pressed — what the document is, who it is for,
 * and one line per record that changes, with the value before and after.
 *
 * The numbers come from the server: the screen posts the form to a preview
 * endpoint that runs the same calculation the save runs, and renders whatever it
 * gets back. Nothing here adds up money on its own, so the window cannot promise
 * a figure the save will not keep.
 */
export type ImpactAmount = {
  label: string;
  value: number;
  /** The figure the document is really about (the total), printed larger. */
  emphasis?: boolean;
  /**
   * A count is not money: «عدد الأسطر» printed as «1.00 ج.م» because every
   * figure went through the currency formatter. Anything that is a number of
   * things says so here.
   */
  format?: "money" | "count";
};

export type ImpactLine = {
  label: string;
  before?: string | number | null;
  after?: string | number | null;
  /** The line says what kind of change it is when a before/after pair is not enough. */
  note?: string;
};

export type ImpactJournalLine = { account: string; debit: number; credit: number };

export type ImpactPreview = {
  /** «سند صرف نقدية», «فاتورة بيع»… */
  kind: string;
  reference?: string | null;
  party?: { label: string; name: string } | null;
  amounts: ImpactAmount[];
  /** One line per record the save changes. */
  effects: ImpactLine[];
  journal?: { label: string; lines: ImpactJournalLine[]; total: number } | null;
  /** Things that would go negative, or that the save would refuse. */
  warnings: string[];
};

export type ImpactPreviewDialogProps = {
  open: boolean;
  preview: ImpactPreview | null;
  loading?: boolean;
  busy?: boolean;
  error?: string | null;
  confirmLabel?: string;
  busyLabel?: string;
  /**
   * Items the shelf cannot cover. The server refuses the save with these, and
   * the question is asked here, in the card the reader is already looking at:
   * asking it in a second dialog over this one left «بنحسب…» spinning with a
   * confirm button that could never be pressed.
   */
  shortfalls?: { productName: string; requested: number; available: number; resultingBalance?: number }[];
  onCancel: () => void;
  onConfirm: () => void;
  onConfirmNegative?: () => void;
};

/**
 * Every figure goes through the app's one formatter: Arabic words, Latin digits
 * (1,234.56 — never ١٢٣). A new window that printed Arabic-Indic digits broke the
 * rule every other screen follows.
 */
function figure(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  return formatNumberAr(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function ImpactPreviewDialog({
  open,
  preview,
  loading = false,
  busy = false,
  error,
  confirmLabel,
  busyLabel,
  shortfalls,
  onCancel,
  onConfirm,
  onConfirmNegative,
}: ImpactPreviewDialogProps) {
  const { t } = useI18n();
  const blocked = Boolean(error);
  const short = shortfalls ?? [];

  return (
    <FormModal
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title={
        preview
          ? `${preview.kind}${preview.reference ? ` — ${preview.reference}` : ""}`
          : error
            ? t("ui.theSaveWasStoppedBeforeItStarted")
            : t("ui.whatWillHappenExactly")
      }
      wide
    >
      <div className="space-y-4 text-sm">
        {loading && <p className="rounded-lg bg-slate-50 p-3 text-slate-600">{t("ui.calculatingTheEffect")}</p>}

        {short.length > 0 && (
          <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <p className="font-semibold">{t("sales.negativeStockTitle")}</p>
            <ul className="mt-2 space-y-1 text-xs">
              {short.map((line) => (
                <li key={line.productName}>
                  {t("sales.negativeStockLine", {
                    product: line.productName,
                    requested: line.requested,
                    available: line.available,
                    resulting: line.resultingBalance ?? line.available - line.requested,
                  })}
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">
            {/* When the effect is on screen under this line, the line must not
                say the effect could not be worked out: the reader sees a full
                before/after right below it and stops trusting both. */}
            <p className="font-semibold">{preview ? t("ui.worthKnowingBeforeYouConfirm") : t("ui.couldNotPrepareTheEffect")}</p>
            <p className="mt-1 whitespace-pre-line">{error}</p>
          </div>
        )}

        {preview && !loading && (
          <>
            {preview.party && (
              <p className="text-slate-700">
                <span className="font-semibold">{preview.party.label}:</span> {preview.party.name}
              </p>
            )}

            {preview.amounts.length > 0 && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {preview.amounts.map((amount) => (
                  <div
                    key={amount.label}
                    className={`rounded-lg border p-2.5 ${amount.emphasis ? "border-slate-300 bg-slate-50" : "border-slate-200"}`}
                  >
                    <p className="text-xs text-slate-500">{amount.label}</p>
                    <p className={`mt-0.5 font-semibold text-slate-900 ${amount.emphasis ? "text-base" : ""}`}>
                      {amount.format === "count" ? formatNumberAr(amount.value) : `${figure(amount.value)} ج.م`}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg border border-slate-200">
              <p className="border-b border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-800">
                {t("ui.whatWillHappenExactly")}
              </p>
              <ul className="divide-y divide-slate-100">
                {preview.effects.map((line) => (
                  <li key={`${line.label}-${line.before}-${line.after}`} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                    <span className="text-slate-700">{line.label}</span>
                    <span className="font-medium text-slate-900">
                      {line.before !== undefined || line.after !== undefined ? (
                        <>
                          <span className="text-slate-500">{figure(line.before)}</span>
                          <span className="mx-1 text-slate-400">←</span>
                          <span>{figure(line.after)}</span>
                        </>
                      ) : (
                        figure(line.note)
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {preview.journal && preview.journal.lines.length > 0 && (
              <div className="rounded-lg border border-slate-200">
                <p className="border-b border-slate-200 bg-slate-50 px-3 py-2 font-semibold text-slate-800">
                  {preview.journal.label}
                </p>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-500">
                      <th className="px-3 py-1.5 text-start font-medium">{t("ui.account")}</th>
                      <th className="px-3 py-1.5 text-end font-medium">{t("ui.debit")}</th>
                      <th className="px-3 py-1.5 text-end font-medium">{t("ui.credit")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.journal.lines.map((line) => (
                      <tr key={`${line.account}-${line.debit}-${line.credit}`} className="border-t border-slate-100">
                        <td className="px-3 py-1.5 text-slate-700">{line.account}</td>
                        <td className="px-3 py-1.5 text-end text-slate-900">{line.debit ? figure(line.debit) : "—"}</td>
                        <td className="px-3 py-1.5 text-end text-slate-900">{line.credit ? figure(line.credit) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {preview.warnings.length > 0 && (
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
                <p className="font-semibold">{t("ui.watchOut")}</p>
                <ul className="mt-1 list-disc space-y-1 pe-5">
                  {preview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm"
          >
            {t("ui.backToEdit")}
          </button>
          {short.length > 0 && onConfirmNegative && (
            <button
              type="button"
              onClick={onConfirmNegative}
              disabled={busy}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
            >
              {t("sales.negativeStockContinue")}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy || loading || blocked || !preview || short.length > 0}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy ? (busyLabel ?? t("ui.saving")) : (confirmLabel ?? t("ui.confirmAndSave"))}
          </button>
        </div>
      </div>
    </FormModal>
  );
}
