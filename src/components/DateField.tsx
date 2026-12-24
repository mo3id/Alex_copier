"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Calendar } from "lucide-react";
import { useI18n } from "@/i18n/context";

/**
 * A date field that reads day/month/year, like every other date on the screen.
 *
 * A native `<input type="date">` shows the date in whatever order the browser
 * is set to — on an English-configured machine that is 12/24/2026, which the
 * accountants read as a different day, or as broken. The order of a native date
 * input cannot be set from the page, so this is a text field that speaks one
 * order: dd/mm/yyyy, the order Egypt reads.
 *
 * The value it takes and gives back is the ISO date the rest of the app stores
 * (`yyyy-mm-dd`). Text that is not a real dd/mm/yyyy date never reaches the
 * form: it is marked invalid while being typed and put back to the last good
 * value when the field is left.
 */

export interface DateFieldProps {
  /** The date as `yyyy-mm-dd`, or "" for none. */
  value: string;
  /** Called with `yyyy-mm-dd` when the typed date is a real one. */
  onChange: (iso: string) => void;
  id?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  autoComplete?: string;
  /** Earliest allowed date, as `yyyy-mm-dd`. */
  min?: string;
  /** Latest allowed date, as `yyyy-mm-dd`. */
  max?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
  onBlur?: () => void;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `yyyy-mm-dd` → `dd/mm/yyyy`, and anything else → "". */
export function toDisplayDate(iso: string): string {
  const match = ISO.exec((iso ?? "").trim());
  if (!match) return "";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * `dd/mm/yyyy` → `yyyy-mm-dd`, or null when the text is not a real date.
 * A day above 31, a month above 12, or 31/02 are all refused rather than
 * rolled over into the next month.
 */
export function toIsoDate(text: string): string | null {
  const trimmed = (text ?? "").trim();
  if (!trimmed) return "";
  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed);
  if (!parts) return null;
  const day = Number(parts[1]);
  const month = Number(parts[2]);
  const year = Number(parts[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export default function DateField({
  value,
  onChange,
  id,
  name,
  required,
  disabled,
  className,
  placeholder = "dd/mm/yyyy",
  autoComplete,
  min,
  max,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  onBlur,
}: DateFieldProps) {
  const { t } = useI18n();
  const autoId = useId();
  const fieldId = id || autoId;
  const pickerRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => toDisplayDate(value));
  const [invalid, setInvalid] = useState(false);

  // The form can set the date itself (a preset, a cleared form); the field
  // follows it instead of keeping text of its own.
  useEffect(() => {
    setText(toDisplayDate(value));
    setInvalid(false);
  }, [value]);

  /** A date outside the allowed range is not a date this field can accept. */
  const inRange = (iso: string) => {
    if (!iso) return true;
    if (min && iso < min) return false;
    if (max && iso > max) return false;
    return true;
  };

  const commit = () => {
    const iso = toIsoDate(text);
    if (iso === null || !inRange(iso)) {
      setInvalid(true);
      setText(toDisplayDate(value));
      return;
    }
    setInvalid(false);
    setText(toDisplayDate(iso));
    if (iso !== value) onChange(iso);
  };

  /**
   * The calendar button. It opens the browser's own date picker — the native
   * sheet on a phone — and whatever is picked comes back as an ISO date, so the
   * field still reads day/month/year. Typing stays available for anyone who
   * prefers it, and the button is a real button, so it is reachable by Tab and
   * opened by Enter or Space like every other control.
   */
  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    try {
      picker.showPicker();
    } catch {
      picker.focus();
      picker.click();
    }
  };

  return (
    <span className="relative flex items-center">
    <input
      id={fieldId}
      name={name}
      type="text"
      inputMode="numeric"
      // A date reads left to right even on a right-to-left screen: without the
      // explicit alignment the field showed «/12/2026» and cut the day off at
      // the edge while it was focused.
      dir="ltr"
      style={{ textAlign: "left" }}
      autoComplete={autoComplete}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      value={text}
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid ?? (invalid || undefined)}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        // A complete, real date takes effect at once, so a form that reads the
        // value on save never sees an older date than the one on screen.
        const iso = toIsoDate(next);
        if (iso && inRange(iso)) {
          setInvalid(false);
          if (iso !== value) onChange(iso);
        } else {
          setInvalid(next.trim() !== "");
        }
      }}
      onBlur={() => {
        commit();
        onBlur?.();
      }}
      className={
        className ??
        "w-full rounded-lg border border-gray-300 px-3 py-2 pe-9 text-start text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
      }
    />
    <input
      ref={pickerRef}
      type="date"
      tabIndex={-1}
      aria-hidden
      value={ISO.test(value) ? value : ""}
      onChange={(event) => onChange(event.target.value)}
      className="pointer-events-none absolute h-0 w-0 opacity-0"
    />
    <button
      type="button"
      onClick={openPicker}
      disabled={disabled}
      aria-label={t("common.openCalendar")}
      title={t("common.openCalendar")}
      className="absolute end-1 inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
    >
      <Calendar size={15} strokeWidth={2.2} />
    </button>
    </span>
  );
}
