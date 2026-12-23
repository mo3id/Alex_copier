"use client";

import type { ReactNode } from "react";
import { formatNumberByLocale } from "@/lib/format-number";

/** Shared shells and formatters for the dashboard sections. */

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${className}`}>
      {children}
    </section>
  );
}

/**
 * An empty section costs one line, not a card.
 *
 * A card of zeros on a client's screen reads as a broken page. The line names
 * the section and says why there is nothing: the reason is what tells the reader
 * whether to wait for data or go looking for it.
 */
export function EmptyCard({ title, reason }: { title: string; reason: string }) {
  return (
    <section className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-dashed border-slate-200 bg-white/60 px-4 py-2.5">
      <span className="text-xs font-semibold text-slate-600">{title}</span>
      <span className="text-[11px] text-slate-400">— {reason}</span>
    </section>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="text-base font-semibold text-slate-800">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}

function currencySuffix(locale: string | undefined): string {
  return locale === "en" ? "EGP" : "ج.م";
}

/**
 * A negative amount is written with the sign first, in both languages: the
 * Arabic locale emits its own minus inside the digits ("؜-٩٩٬٢١٦"), which
 * flips to the end of the line the moment the surrounding direction changes.
 * Formatting the absolute value and prefixing the sign keeps "-99,216 EGP" and
 * "-٩٩٬٢١٦ ج.م" reading the same way wherever they sit on the page.
 */
function signed(value: number, formatted: string): string {
  return value < 0 ? `-${formatted}` : formatted;
}

export function money(value: number, locale: string | undefined): string {
  return signed(
    value,
    `${formatNumberByLocale(Math.abs(value), locale, { maximumFractionDigits: 0 })} ${currencySuffix(locale)}`,
  );
}

export function moneyExact(value: number, locale: string | undefined): string {
  const rounded = Math.round(value * 100) / 100;
  const hasFraction = Math.abs(rounded - Math.trunc(rounded)) > 0.001;
  return signed(
    rounded,
    `${formatNumberByLocale(Math.abs(rounded), locale, {
      minimumFractionDigits: hasFraction ? 2 : 0,
      maximumFractionDigits: 2,
    })} ${currencySuffix(locale)}`,
  );
}

export function count(value: number, locale: string | undefined): string {
  return formatNumberByLocale(value, locale, { maximumFractionDigits: 0 });
}

export function percent(value: number | null, locale: string | undefined): string {
  if (value === null) return "—";
  return `${formatNumberByLocale(value, locale, { maximumFractionDigits: 1 })}%`;
}

export function signedPercent(value: number | null, locale: string | undefined): string | null {
  if (value === null) return null;
  const formatted = formatNumberByLocale(Math.abs(value), locale, { maximumFractionDigits: 1 });
  return `${value >= 0 ? "▲" : "▼"} ${formatted}%`;
}

export function Stat({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "positive" | "negative" | "warning";
}) {
  const toneClass =
    tone === "positive"
      ? "text-emerald-700"
      : tone === "negative"
        ? "text-rose-700"
        : tone === "warning"
          ? "text-amber-700"
          : "text-slate-800";
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5">
      <p className="text-[11px] font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${toneClass}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-slate-400">{hint}</p> : null}
    </div>
  );
}
