"use client";

import { useEffect, useState } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { useI18n } from "@/i18n/context";

/**
 * The frame a list draws while its rows are on the way.
 *
 * Before this, a list rendered «جاري التحميل...» as a line of text, so the page
 * jumped into a table once the data landed. The skeleton draws the table it is
 * about to become — the same number of columns, the same row height — so the
 * frame is there from the first paint and nothing moves when the rows arrive.
 *
 * `SlowHint` is the other half: a request that is still running after three
 * seconds says so, so a slow load does not read as a frozen page.
 */
export interface ListSkeletonProps {
  /** How many columns the real table has. */
  columns: number;
  /** How many placeholder rows to draw. */
  rows?: number;
  /** Extra classes for the wrapper, usually the same as the real table's. */
  className?: string;
  /** Row height in pixels; keep it equal to the real row. */
  rowHeight?: number;
}

export default function ListSkeleton({
  columns,
  rows = 8,
  className = "",
  rowHeight = 52,
}: ListSkeletonProps) {
  const cols = Math.max(1, columns);
  return (
    <div className={`animate-pulse ${className}`} aria-hidden="true" data-testid="list-skeleton">
      <div className="flex gap-4 border-b border-slate-100 px-4 py-3">
        {Array.from({ length: cols }).map((_, index) => (
          <span key={index} className="h-3 flex-1 rounded bg-slate-200/80" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} className="flex items-center gap-4 border-b border-slate-50 px-4" style={{ height: rowHeight }}>
          {Array.from({ length: cols }).map((_, colIndex) => (
            <span
              key={colIndex}
              className="h-3 flex-1 rounded bg-slate-100"
              // A little variation so the frame reads as rows, not a grid.
              style={{ maxWidth: colIndex === 0 ? "60%" : undefined }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Appears only after the wait has gone on long enough to need explaining.
 * A quick load never shows it.
 */
export function SlowRequestHint({ label: labelProp, afterMs = 3000 }: { label?: string; afterMs?: number }) {
  const { t } = useI18n();
  const label = labelProp ?? t("ui.theLoadIsTakingLonger");
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), afterMs);
    return () => clearTimeout(timer);
  }, [afterMs]);

  if (!slow) return null;
  return (
    <p role="status" className="flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-amber-700">
      <span className="inline-block h-2 w-2 animate-ping rounded-full bg-amber-500" />
      {label}
    </p>
  );
}

/** A statistic card that shows its number, or a dash, from the first render. */
export function StatValue({ value, loading, format }: { value: number | string | null | undefined; loading?: boolean; format?: (value: number) => string }) {
  if (loading || value === null || value === undefined) {
    return <span className="inline-block h-6 w-16 rounded bg-slate-200/70" aria-label="…" />;
  }
  const text = typeof value === "number" ? (format ? format(value) : formatNumberAr(value)) : value;
  return <>{text}</>;
}

/**
 * What a list shows when its request failed.
 *
 * Before this, a failed load fell through to the same empty state a genuinely
 * empty list shows — so a broken request and "no records yet" looked identical,
 * and the page quietly said there was nothing to see. This says the load failed,
 * in one line a phone can read, and offers the retry.
 */
export function ListErrorState({
  message: messageProp,
  retryLabel: retryLabelProp,
  onRetry,
}: {
  message?: string;
  retryLabel?: string;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const message = messageProp ?? t("ui.couldNotLoadTheData");
  const retryLabel = retryLabelProp ?? t("ui.retry");
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-8 text-center dark:border-rose-900/60 dark:bg-rose-950/30"
    >
      <p className="text-sm font-medium text-rose-800 dark:text-rose-200">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-rose-700"
        >
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}
