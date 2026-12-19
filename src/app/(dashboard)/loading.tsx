"use client";

import { useI18n } from "@/i18n/context";

/**
 * What the user sees while the server is building a screen.
 *
 * Without this file a navigation showed nothing at all until the server
 * component had its data, so first paint was the time to first byte plus the
 * whole query. Next paints this immediately instead, then swaps in the page.
 * It is a static skeleton on purpose: no data and nothing that can be wrong,
 * and it disappears the moment the real screen arrives. Its one hook reads the
 * language so the screen-reader line is not a second copy of the Arabic.
 */
export default function DashboardLoading() {
  const { t } = useI18n();
  return (
    <div className="space-y-4 p-4 sm:p-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">{t("shell.loading")}</span>

      {/* Page title and the primary action */}
      <div className="flex items-center justify-between gap-4">
        <div className="h-7 w-48 animate-pulse rounded-lg bg-slate-200" />
        <div className="h-10 w-32 animate-pulse rounded-xl bg-slate-200" />
      </div>

      {/* The stat cards every list screen opens with */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="h-3 w-20 animate-pulse rounded bg-slate-200" />
            <div className="mt-3 h-6 w-24 animate-pulse rounded bg-slate-200" />
          </div>
        ))}
      </div>

      {/* The table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3">
          <div className="h-4 w-28 animate-pulse rounded bg-slate-200" />
          <div className="h-4 w-20 animate-pulse rounded bg-slate-200" />
          <div className="ms-auto h-9 w-56 animate-pulse rounded-lg bg-slate-200" />
        </div>
        <div className="divide-y divide-slate-100">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="flex items-center gap-4 px-4 py-3.5">
              <div className="h-4 w-32 animate-pulse rounded bg-slate-200" />
              <div className="h-4 w-24 animate-pulse rounded bg-slate-100" />
              <div className="h-4 w-16 animate-pulse rounded bg-slate-100" />
              <div className="ms-auto h-4 w-20 animate-pulse rounded bg-slate-200" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
