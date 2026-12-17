"use client";

import type { ReactNode } from "react";

/**
 * One row action in a list.
 *
 * Every list used to draw its row actions differently: some showed «عرض» /
 * «تعديل» / «حذف» as words, others showed the same actions as bare icons whose
 * only label lived in a title attribute. To an accountant the icon row reads as
 * a missing button, and anything looking for a button called «حذف» finds
 * nothing. This component renders the one shape everywhere: the icon, the label
 * beside it, and an accessible name on the button itself.
 *
 * It only draws: the caller keeps its own handler, permission check and
 * disabled state, so what a button does never changes here.
 */
export type RowActionTone = "neutral" | "primary" | "danger" | "success" | "warning";

const TONES: Record<RowActionTone, string> = {
  neutral: "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100",
  primary: "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100",
  danger: "border-red-200 bg-red-50 text-red-600 hover:bg-red-100",
  success: "border-green-200 bg-green-50 text-green-700 hover:bg-green-100",
  warning: "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100",
};

export interface RowActionProps {
  /** The words on the button, in the interface language. */
  label: string;
  icon?: ReactNode;
  onClick?: () => void;
  tone?: RowActionTone;
  disabled?: boolean;
  /** Extra context for the tooltip, e.g. why the action is unavailable. */
  hint?: string;
  className?: string;
}

export default function RowAction({
  label,
  icon,
  onClick,
  tone = "neutral",
  disabled = false,
  hint,
  className = "",
}: RowActionProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint ?? label}
      aria-label={label}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${TONES[tone]} ${className}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}
