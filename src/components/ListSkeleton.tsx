"use client";

import { useEffect, useState } from "react";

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
export function SlowRequestHint({ label = "التحميل بياخد وقت أطول من المعتاد…", afterMs = 3000 }: { label?: string; afterMs?: number }) {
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
  const text = typeof value === "number" ? (format ? format(value) : value.toLocaleString("ar-EG")) : value;
  return <>{text}</>;
}
