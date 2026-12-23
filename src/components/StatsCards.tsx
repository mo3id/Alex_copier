"use client";

import { ReactNode } from "react";
import { formatNumberAr } from "@/lib/format-number";
import { SECTION_THEME, type SectionKey } from "@/components/design/sections";

type Tone =
  | "amber"
  | "red"
  | "green"
  | "emerald"
  | "blue"
  | "sky"
  | "purple"
  | "violet"
  | "orange"
  | "rose"
  | "slate";

const TONES: Record<Tone, { card: string; icon: string; text: string }> = {
  amber: { card: "border-amber-200 bg-amber-50", icon: "bg-amber-100 text-amber-700", text: "text-amber-700" },
  red: { card: "border-red-200 bg-red-50", icon: "bg-red-100 text-red-700", text: "text-red-600" },
  green: { card: "border-green-200 bg-green-50", icon: "bg-green-100 text-green-700", text: "text-green-700" },
  emerald: { card: "border-emerald-200 bg-emerald-50", icon: "bg-emerald-100 text-emerald-700", text: "text-emerald-700" },
  blue: { card: "border-blue-200 bg-blue-50", icon: "bg-blue-100 text-blue-700", text: "text-blue-700" },
  sky: { card: "border-sky-200 bg-sky-50", icon: "bg-sky-100 text-sky-700", text: "text-sky-700" },
  purple: { card: "border-purple-200 bg-purple-50", icon: "bg-purple-100 text-purple-700", text: "text-purple-700" },
  violet: { card: "border-violet-200 bg-violet-50", icon: "bg-violet-100 text-violet-700", text: "text-violet-700" },
  orange: { card: "border-orange-200 bg-orange-50", icon: "bg-orange-100 text-orange-700", text: "text-orange-700" },
  rose: { card: "border-rose-200 bg-rose-50", icon: "bg-rose-100 text-rose-700", text: "text-rose-600" },
  slate: { card: "border-slate-200 bg-slate-50", icon: "bg-slate-100 text-slate-600", text: "text-slate-700" },
};

export interface StatItem {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  tone?: Tone;
  sub?: ReactNode;
}

const GRID: Record<string, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-3 2xl:grid-cols-5",
  6: "grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6",
};

/**
 * A section's tiles all wear the section's colour. The number stays the loudest
 * thing in the tile by size and weight, not by hue: five colours inside one
 * section read as five meanings where there is only one.
 */
export default function StatsCards({
  stats,
  columns = 4,
  loading = false,
  section,
}: {
  stats: StatItem[];
  columns?: 2 | 3 | 4 | 5 | 6;
  loading?: boolean;
  section?: SectionKey;
}) {
  return (
    <div className={`grid grid-cols-1 gap-3 ${GRID[columns]}`}>
      {stats.map((stat, index) => {
        const theme = section ? SECTION_THEME[section] : null;
        const tone = TONES[stat.tone || "slate"];
        const card = theme ? `${theme.surface} ${theme.border}` : tone.card;
        const iconBox = theme ? theme.chip : tone.icon;
        const valueText = theme ? "text-slate-900" : tone.text;
        return (
          <div key={index} className={`flex items-center gap-3 rounded-xl border p-3 ${card}`}>
            {stat.icon && (
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${iconBox}`}>
                {stat.icon}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-medium leading-tight text-slate-500">{stat.label}</p>
              {loading ? (
                <div className="mt-1.5 h-5 w-16 animate-pulse rounded bg-slate-200" aria-label="loading" />
              ) : (
                <p className={`mt-0.5 break-words text-base font-bold leading-tight tabular-nums sm:text-lg ${valueText}`}>{typeof stat.value === "number" ? formatNumberAr(stat.value) : stat.value}</p>
              )}
              {stat.sub && <p className="mt-0.5 text-xs font-medium leading-tight text-slate-400">{stat.sub}</p>}
            </div>
          </div>
        );
      })}
    </div>
  );
}