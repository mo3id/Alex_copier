"use client";

import { useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { formatNumberAr } from "@/lib/format-number";

/**
 * The confirmation for deleting one journal entry.
 *
 * The books keep every entry, so a delete is the exception and the dialog has to
 * earn it: it says which entry, how much money it moves, which accounts move, and
 * what happens to the balances afterwards. A reason is required — the server
 * refuses without one, and the button says so instead of failing silently.
 */
export interface JournalEntryDeleteTarget {
  entryNumber: string;
  description: string;
  date: string;
  totalDebit: number;
  items: { debit: number; credit: number; account: { code: string; name: string } }[];
}

interface Props {
  entry: JournalEntryDeleteTarget;
  busy?: boolean;
  error?: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}

const MIN_REASON = 5;

export default function JournalEntryDeleteDialog({ entry, busy = false, error = "", onConfirm, onClose }: Props) {
  const [reason, setReason] = useState("");
  const [localError, setLocalError] = useState("");
  const titleId = useId();
  const reasonId = useId();
  const tooShort = reason.trim().length < MIN_REASON;
  const shown = localError || error;

  const confirm = () => {
    if (tooShort) {
      setLocalError(`سبب الحذف إلزامي — اكتب سبب واضح (${MIN_REASON} حروف على الأقل).`);
      return;
    }
    setLocalError("");
    onConfirm(reason.trim());
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby={titleId} dir="rtl">
      <div className="mt-16 w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="border-b border-red-100 bg-red-50 px-4 py-3">
          <p id={titleId} className="text-sm font-bold text-red-800">حذف القيد {entry.entryNumber}</p>
          <p className="mt-0.5 text-xs text-red-700">الحذف نهائي. النسخة الكاملة من القيد بتتحفظ في سجل التدقيق قبل الحذف.</p>
        </div>

        <div className="space-y-3 px-4 py-4 text-sm text-slate-700">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed">
            <p><span className="font-semibold text-slate-800">الوصف: </span>{entry.description}</p>
            <p className="mt-1"><span className="font-semibold text-slate-800">التاريخ: </span>{new Date(entry.date).toLocaleDateString("ar-EG-u-nu-latn")}</p>
            <p className="mt-1"><span className="font-semibold text-slate-800">الإجمالي: </span>{formatNumberAr(entry.totalDebit)} ج.م</p>
            <p className="mt-1"><span className="font-semibold text-slate-800">عدد الأسطر: </span>{entry.items.length}</p>
            <p className="mt-1"><span className="font-semibold text-slate-800">الحسابات: </span>{entry.items.map((line) => line.account?.name ?? "—").join(" · ")}</p>
          </div>

          {/* What happens to the money, not just «سيتم الحذف». */}
          <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
            الحذف بيشيل القيد من دفتر اليومية، فرصيد الحسابات اللي فوق بيتغيّر بالمبالغ دي، وميزان المراجعة بيتحدّث.
            لو القيد ده معمول من سند أو فاتورة، الحذف هنا ما بيحذفش المستند نفسه — بيتحذف القيد بس.
          </p>

          <div>
            <label htmlFor={reasonId} className="mb-1 block text-xs font-medium text-slate-700">
              سبب الحذف <span className="text-red-600">*</span>
            </label>
            <textarea
              id={reasonId}
              value={reason}
              onChange={(event) => { setReason(event.target.value); setLocalError(""); }}
              rows={3}
              placeholder="مثال: قيد افتتاحي لصنف مؤرشف — مالوش مستند يرد عليه"
              aria-required="true"
              aria-invalid={shown ? true : undefined}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-100"
            />
          </div>

          {shown && <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">{shown}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            رجوع
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <Trash2 size={14} /> {busy ? "جارٍ الحذف…" : "حذف القيد نهائيًا"}
          </button>
        </div>
      </div>
    </div>
  );
}
