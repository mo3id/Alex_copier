"use client";

import { useEffect, useState } from "react";
import FormModal from "@/components/FormModal";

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
  confirmLabel = "حذف نهائي",
  busyLabel = "جارٍ الحذف…",
  placeholder = "اكتب سبب الحذف…",
  minReasonLength = 3,
  busy = false,
  error,
  onCancel,
  onConfirm,
}: GuardedDeleteDialogProps) {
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
          <p className="mt-1 font-semibold">اللي هيحصل بالظبط:</p>
          <ul className="mt-1 list-disc space-y-1 pe-5">
            {consequences.map((line) => (
              <li key={line}>{line}</li>
            ))}
            <li>سبب الحذف هيتسجل في سجل الاعتمادات باسمك.</li>
          </ul>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-slate-700">
            سبب الحذف <span className="text-rose-600">*</span>
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            placeholder={placeholder}
          />
          {tooShort && reason.length > 0 && (
            <p className="mt-1 text-xs text-rose-600">اكتب سبباً من {minReasonLength} حروف على الأقل</p>
          )}
        </div>
        {error && <div className="rounded-lg bg-rose-50 p-2.5 text-xs font-medium text-rose-700">{error}</div>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-gray-300 px-4 py-2 text-sm">
            رجوع
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason.trim())}
            disabled={busy || tooShort}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </FormModal>
  );
}
