"use client";

import { useCallback } from "react";
import { useI18n } from "@/i18n/context";
import ReportPrintButton from "@/components/reports/ReportPrintButton";
import type { PrintMetaField } from "@/lib/print-document";
import type { Page } from "@/lib/permissions";

/** Cells and rows the paper should never carry: action buttons, hidden ids. */
const SKIP = "[data-print-skip], .no-print, [aria-hidden='true']";

/** The words in a cell, without the controls a screen draws inside it. */
function cellText(node: Element | null): string {
  if (!node) return "";
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll("button, a, svg, input, select, [role='button']").forEach((el) => el.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** A column of row controls is a screen affordance, never a printed column. */
const ACTION_COLUMN = /^(الإجراءات|العمليات|إجراءات|actions?|operations?)$/i;

/**
 * The rows of the table on screen, as the printer wants them.
 *
 * A list screen already shows exactly what the user filtered and searched for,
 * so the print button reads that table instead of asking every page to hand its
 * columns over a second time — which is also how a hidden id or a row of action
 * icons would end up on paper.
 */
export function readTableRows(selector?: string): { headers: string[]; rows: string[][] } {
  const table = (selector ? document.querySelector(selector) : document.querySelector("table")) as
    | HTMLTableElement
    | null;
  if (!table) return { headers: [], rows: [] };

  const headCells = Array.from(table.querySelectorAll("thead tr:last-child > th, thead tr:last-child > td"));
  const keep: number[] = [];
  const headers: string[] = [];
  headCells.forEach((cell, index) => {
    const text = cellText(cell);
    if (!text || cell.matches(SKIP) || ACTION_COLUMN.test(text)) return;
    keep.push(index);
    headers.push(text);
  });

  const rows: string[][] = [];
  for (const tr of Array.from(table.querySelectorAll("tbody tr"))) {
    if (tr.matches(SKIP)) continue;
    const cells = Array.from(tr.children);
    // A one-cell row is the "nothing here" message, not data.
    if (cells.length <= 1) continue;
    const row = keep.map((index) => cellText(cells[index] ?? null));
    if (row.some((value) => value !== "")) rows.push(row);
  }

  // A column that is blank on every row (a status chip, an icon) is dropped
  // with its header, so the paper never carries an empty column.
  const used = headers.map((_, column) => rows.some((row) => (row[column] ?? "") !== ""));
  return {
    headers: headers.filter((_, column) => used[column]),
    rows: rows.map((row) => row.filter((_, column) => used[column])),
  };
}

/**
 * Print the filtered list that is on screen.
 *
 * The paper work is the reports' own printer (`ReportPrintButton`): the same A4
 * layout, the same "this is many pages, the Excel export holds the same rows"
 * confirmation, the same `print` permission the rest of the documents use.
 */
export default function TablePrintButton({
  page,
  title,
  filename,
  getRows,
  tableSelector,
  count,
  disabled,
}: {
  /** The RBAC page key the print permission is checked against. */
  page: Page;
  title: string;
  filename: string;
  /**
   * Every row the page's filter matches, walked from the server — the same
   * function the Excel export uses. Without it the button can only print the
   * page of rows on screen, which is why every list passes it.
   */
  getRows?: () =>
    | { headers: string[]; rows: string[][]; meta?: PrintMetaField[] }
    | Promise<{ headers: string[]; rows: string[][]; meta?: PrintMetaField[] }>;
  /** The table to print when the page cannot hand over its full list. */
  tableSelector?: string;
  /** The page's own filtered total, when it is larger than the rows on screen. */
  count?: number;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();

  const buildRows = useCallback(async () => {
    if (getRows) {
      const all = await getRows();
      // The page's own header block (company, period, print date) travels with
      // its rows; dropping it left the sheet with a row count and nothing else.
      const meta: PrintMetaField[] = [...(all.meta ?? []), {
        label: locale === "ar" ? "عدد الصفوف المطبوعة" : "Rows printed",
        value: String(all.rows.length),
      }];
      if (count !== undefined && count > all.rows.length) {
        meta.push({
          label: locale === "ar" ? "إجمالي النتائج بعد الفلتر" : "Total after filters",
          value: String(count),
        });
      }
      return { headers: all.headers, rows: all.rows, meta };
    }
    const { headers, rows } = readTableRows(tableSelector);
    const meta: PrintMetaField[] = [
      {
        label: locale === "ar" ? "عدد الصفوف المطبوعة" : "Rows printed",
        value: String(rows.length),
      },
    ];
    if (count !== undefined && count > rows.length) {
      meta.push({
        label: locale === "ar" ? "إجمالي النتائج بعد الفلتر" : "Total after filters",
        value: String(count),
      });
    }
    return { headers, rows, meta };
  }, [getRows, tableSelector, count, locale]);

  return (
    <ReportPrintButton
      page={page}
      title={title}
      filename={filename}
      getRows={buildRows}
      disabled={disabled}
    />
  );
}
