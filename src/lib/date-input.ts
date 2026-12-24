/**
 * A date field arrives from a form as a string ("2026-12-21"), and Prisma
 * refuses a string where the column is a DateTime: the whole save dies as a
 * 500 and the screen only says «تعذرت الإضافة». Two real reports from 22/12
 * were exactly that — a machine could not be created with a purchase date.
 *
 * So a date from a form is turned into a Date here, or refused by name before
 * anything reaches the database. An empty value is «no date», not an error.
 */
import { egyptDayStart, egyptDayEnd } from "@/lib/datetime";

export type ParsedDate = { ok: true; value: Date | null } | { ok: false };

export function parseDateInput(value: unknown): ParsedDate {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? { ok: false } : { ok: true, value };
  if (typeof value === "number") {
    const fromNumber = new Date(value);
    return Number.isNaN(fromNumber.getTime()) ? { ok: false } : { ok: true, value: fromNumber };
  }
  if (typeof value !== "string") return { ok: false };
  const text = value.trim();
  if (!text) return { ok: true, value: null };
  // A date without a time is read as the start of that day, the same way the
  // rest of the app stores a document date.
  const isoDayOnly = /^\d{4}-\d{2}-\d{2}$/.test(text);
  const parsed = new Date(isoDayOnly ? `${text}T00:00:00.000Z` : text);
  return Number.isNaN(parsed.getTime()) ? { ok: false } : { ok: true, value: parsed };
}

/**
 * The two ends of a day filter, from a query string. A date the screen sent in
 * a shape nobody can read used to become an Invalid Date and the whole list
 * died as a 500 with a database validation error (a real report from 22/12:
 * `prisma.salesOrder.findMany` with `gte: Invalid Date`). An unreadable bound
 * is now dropped — the list answers without that half of the filter rather than
 * crashing — while a readable one keeps the app's UTC day boundaries.
 */
export function parseDayStart(value: string | null | undefined): Date | null {
  // A day filter is a Cairo calendar day, not a UTC one: a movement at 00:57 in
  // Cairo on the 25th is stored at 22:57Z on the 24th, and a UTC day start put
  // it outside "from the 25th".
  const day = dayOnly(value);
  if (day) return egyptDayStart(day);
  const parsed = parseDateInput(value);
  return parsed.ok ? parsed.value : null;
}

function dayOnly(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

export function parseDayEnd(value: string | null | undefined): Date | null {
  // The end of a day filter is 23:59:59.999 in Cairo, so the window stops where
  // the office day stops instead of running two hours into the next one.
  const day = dayOnly(value);
  if (day) return egyptDayEnd(day);
  const parsed = parseDateInput(value);
  if (!parsed.ok || !parsed.value) return null;
  return parsed.value;
}
