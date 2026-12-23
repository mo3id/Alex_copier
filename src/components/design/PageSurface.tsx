"use client";

import type { ReactNode } from "react";
import { ICON_STROKE, SECTION_THEME, type SectionKey } from "./sections";

/**
 * The three pieces every screen uses so a section looks the same everywhere:
 * its icon chip, its page header, and a tinted panel to group boxes in.
 *
 * A page passes the section key and nothing else: no colour, no class, no icon
 * name. Changing what "treasury" looks like is then one edit in sections.ts,
 * and every screen follows.
 */

export function SectionIcon({
  section,
  size = "md",
}: {
  section: SectionKey;
  size?: "sm" | "md";
}) {
  const theme = SECTION_THEME[section];
  const Icon = theme.icon;
  const box = size === "sm" ? "h-6 w-6 rounded-md" : "h-9 w-9 rounded-xl";
  const glyph = size === "sm" ? "h-3.5 w-3.5" : "h-5 w-5";
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${box} ${theme.chip}`}>
      <Icon className={glyph} strokeWidth={ICON_STROKE} aria-hidden />
    </span>
  );
}

export function PageHeader({
  section,
  title,
  subtitle,
  actions,
}: {
  section: SectionKey;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <SectionIcon section={section} />
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">{title}</h1>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-600">{subtitle}</p> : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function Panel({
  section,
  children,
  className = "",
}: {
  section: SectionKey;
  children: ReactNode;
  className?: string;
}) {
  const theme = SECTION_THEME[section];
  return (
    <section className={`rounded-2xl border p-4 shadow-sm ${theme.border} ${theme.surface} ${className}`}>
      {children}
    </section>
  );
}

/** A box inside a Panel: white on the tint, so the tint stays the frame. */
export function PanelBox({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-white/80 bg-white/85 p-3 ${className}`}>{children}</div>
  );
}
