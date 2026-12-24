"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useI18n } from "@/i18n/context";
import { nextSort, sortQuery, type SortSpec } from "@/lib/list-sort";

/**
 * رأس عمود بيتفرز.
 *
 * A header that cannot be sorted leaves the accountant scrolling 611 pages to
 * find one date. The arrow says which way the whole list is ordered, aria-sort
 * says it to a screen reader, and the click asks the server for that order so
 * it applies to every row, not only the page on screen.
 */
export default function SortableTh({
  label,
  field,
  current,
  dateFields = [],
  className = "px-4 py-2 text-start text-sm font-medium text-gray-500",
  onNavigate,
}: {
  label: string;
  field: string;
  current: SortSpec;
  dateFields?: readonly string[];
  className?: string;
  /** The list decides how a new order reaches it: a router push or its own fetch. */
  onNavigate: (query: string) => void;
}) {
  const { t } = useI18n();
  const active = current.field === field;
  const dir = active ? current.dir : null;
  const arrow = dir === "asc" ? <ArrowUp size={14} className="shrink-0" /> : dir === "desc" ? <ArrowDown size={14} className="shrink-0" /> : <ArrowUpDown size={14} className="shrink-0 text-gray-300" />;
  return (
    <th className={className} aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}>
      <button
        type="button"
        onClick={() => {
          const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
          onNavigate(sortQuery(params, nextSort(current, field, dateFields)));
        }}
        title={t("ui.sortByP1", { p1: label })}
        className={`inline-flex items-center gap-1 ${active ? "font-bold text-slate-800" : ""} hover:text-blue-600`}
      >
        {label}
        {arrow}
      </button>
    </th>
  );
}
