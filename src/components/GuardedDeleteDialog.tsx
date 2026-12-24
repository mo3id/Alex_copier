"use client";

import { useEffect, useState } from "react";
import FormModal from "@/components/FormModal";
import { useI18n } from "@/i18n/context";

/**
 * The one delete dialog every guarded delete renders.
 *
 * A guarded delete always asks the same three things: what is about to go, what
 * will be undone, and why. Writing that dialog once keeps the Arabic wording
 * identical across screens and means a new entity only supplies its own lines.
 */
export type GuardedDeleteDialogProps = {
  open: boolean;
  title: string;
  /** One line per thing that will happen, in the user's language. */
  consequences: string[];
  subject?: string;
  confirmLabel?: string;
  busyLabel?: string;
  placeholder?: string;
  /** Minimum characters; mirrors the server's rule so the button can stay disabled. */
  minReasonLength?: number;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
};

export default function GuardedDeleteDialog({
  open,
  title,
  consequences,
  subject,
  confirmLabel: confirmLabelProp,
  busyLabel: busyLabelProp,
  placeholder: placeholderProp,
  minReasonLength = 3,
  busy = false,
  error,
  onCancel,
  onConfirm,
}: GuardedDeleteDialogProps) {
  const { t } = useI18n();
  const confirmLabel = confirmLabelProp ?? t("ui.deletePermanently");
  const busyLabel = busyLabelProp ?? t("ui.deleting");
  const placeholder = placeholderProp ?? t("ui.writeTheReasonForDeleting_4");
  const [reason, setReason] = useState("");

  // Every open starts from an empty reason: a reason typed for the previous row
  // must never be reused for the next one.
  useEffect(() => {
    if (open) setReason("");
  }, [open]);

  const tooShort = reason.trim().length < minReasonLength;

  return (
    <FormModal
      open={open}
      onClose={() => {
        if (!busy) onCancel();
      }}
      title={title}
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
          {subject && <p className="font-semibold">{subject}</p>}
          <p className="mt-1 font-semibold">{t("ui.whatWillHappenExactly")}</p>
          <ul className="mt-1 list-disc space-y-1 pe-5">
            {consequences.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>{t("ui.theDeletionReasonIsRecorded")}</li>
          </ul>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="guarded-delete-reason">
            {t("ui.deletionReason")} <span className="text-rose-600">*</span>
          </label>
          <textarea
            id="guarded-delete-reason"
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            // The field says it is the thing missing, so nobody has to guess why
            // the button below will not answer.
            aria-invalid={tooShort}
            aria-describedby="guarded-delete-reason-hint"
            className={`w-full rounded-lg border px-3 py-2 text-sm ${tooShort ? "border-rose-300 bg-rose-50/40" : "border-gray-300"}`}
            placeholder={placeholder}
          />
          {/* The placeholder already says what to write, so the line below only
              appears once something has been typed and is still too short.
              Both at once printed the same instruction twice under one box. */}
          {tooShort && reason.trim().length > 0 && (
            <p id="guarded-delete-reason-hint" className="mt-1 text-xs font-medium text-rose-600">
              {reason.length === 0
                ? t("ui.writeTheDeletionReasonHere", { p1: minReasonLength })
                : t("ui.writeAReasonOfAt", { p1: minReasonLength })}
            </p>
          )}
        </div>
        {error && <div className="rounded-lg bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</div>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* A disabled confirm must never be the only feedback: the reason it is
              disabled sits right beside it. */}
          {tooShort && !busy && (
            <span className="me-auto text-xs font-medium text-rose-600">
              {t("ui.theButtonStaysLockedUntil")}
            </span>
          )}
          <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
            {t("ui.back")}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason.trim())}
            disabled={busy || tooShort}
            aria-describedby={tooShort ? "guarded-delete-reason-hint" : undefined}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </FormModal>
  );
}
