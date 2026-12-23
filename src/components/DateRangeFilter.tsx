"use client";

import { useEffect, useState } from "react";

import { useI18n } from "@/i18n/context";

interface DateRangeFilterProps {
  from: string;
  to: string;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
}

function matchesRange(valueIso: string | undefined | null, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!valueIso) return false;
  const dateStr = new Date(valueIso).toISOString().slice(0, 10);
  if (from && dateStr < from) return false;
  if (to && dateStr > to) return false;
  return true;
}

export function inDateRange(valueIso: string | undefined | null, from: string, to: string): boolean {
  return matchesRange(valueIso, from, to);
}

/** ISO (yyyy-mm-dd) → what the office writes: dd/mm/yyyy. */
function isoToDisplay(iso: string): string {
  if (!iso || iso.length < 10) return "";
  const [year, month, day] = iso.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

/**
 * dd/mm/yyyy typed by the user → ISO, or null while it is still incomplete.
 * A native date input renders in the BROWSER's locale and Chrome ignores its
 * `lang`, so the Arabic screen kept showing Month/Day/Year.
 */
export function displayToIso(text: string): string | null {
  const digits = text.replace(/\D/g, "");
  if (digits.length !== 8) return null;
  const day = Number(digits.slice(0, 2));
  const month = Number(digits.slice(2, 4));
  const year = Number(digits.slice(4, 8));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Keeps the slashes in place while the person types. */
export function maskDate(text: string): string {
  const digits = text.replace(/\D/g, "").slice(0, 8);
  const parts = [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4, 8)].filter(Boolean);
  return parts.join("/");
}

function DateField({
  value,
  onChange,
  title,
  placeholder,
}: {
  value: string;
  onChange: (iso: string) => void;
  title: string;
  placeholder: string;
}) {
  const [text, setText] = useState(() => isoToDisplay(value));

  // The page can clear the filter, so the field follows the value it is given.
  useEffect(() => {
    setText((current) => (displayToIso(current) === value ? current : isoToDisplay(value)));
  }, [value]);

  return (
    <input
      type="text"
      inputMode="numeric"
      dir="ltr"
      value={text}
      placeholder={placeholder}
      title={title}
      onChange={(event) => {
        const next = maskDate(event.target.value);
        setText(next);
        if (next === "") {
          onChange("");
          return;
        }
        const iso = displayToIso(next);
        if (iso) onChange(iso);
      }}
      className="w-28 rounded-lg border border-gray-300 px-2 py-2 text-center text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
    />
  );
}

export default function DateRangeFilter({ from, to, onFromChange, onToChange }: DateRangeFilterProps) {
  const { t } = useI18n();
  const placeholder = t("common.datePlaceholder");
  return (
    <div className="flex items-center gap-1">
      <DateField value={from} onChange={onFromChange} title={t("common.from")} placeholder={placeholder} />
      <span className="text-gray-400 text-sm">—</span>
      <DateField value={to} onChange={onToChange} title={t("common.to")} placeholder={placeholder} />
    </div>
  );
}
