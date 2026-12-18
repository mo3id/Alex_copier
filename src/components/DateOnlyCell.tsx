import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";

/**
 * A calendar date, with no time.
 *
 * A contract's start and end are date-only values: they are stored as an
 * instant at midnight and rendered in Cairo time, so a date-only field showed
 * "02:00" or "03:00" under the date depending on the season. A field that is a
 * date gets a date.
 */
export function DateOnlyCell({ value, className = "" }: { value: string | Date | null | undefined; className?: string }) {
  const text = formatEgyptDateDDMMYYYY(value);
  return (
    <span className={`whitespace-nowrap ${className}`} dir="ltr" suppressHydrationWarning>
      {text || "—"}
    </span>
  );
}
