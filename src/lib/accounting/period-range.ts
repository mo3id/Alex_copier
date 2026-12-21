/**
 * The period a report is read over.
 *
 * Every accounting screen offers the same choices — today, yesterday, the last
 * seven days, this month, last month, this year, or a range the reader types —
 * so the meaning of each one lives here instead of in each page. The server
 * resolves the period, which keeps the totals and the printed sheet on the same
 * dates as the rows.
 */
export type PeriodPreset =
  | "today"
  | "yesterday"
  | "last7"
  | "thisMonth"
  | "lastMonth"
  | "thisYear"
  | "custom"
  | "all";

export interface PeriodRange {
  preset: PeriodPreset;
  /** Inclusive start, or null for "from the beginning". */
  from: Date | null;
  /** Inclusive end, or null for "until now". */
  to: Date | null;
}

/** Cairo is the office's clock: a month starts and ends there, not in UTC. */
const OFFICE_OFFSET_MINUTES = 2 * 60;

function startOfOfficeDay(date: Date): Date {
  const shifted = new Date(date.getTime() + OFFICE_OFFSET_MINUTES * 60_000);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
      OFFICE_OFFSET_MINUTES * 60_000,
  );
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60_000);
}

function startOfMonth(date: Date): Date {
  const shifted = new Date(date.getTime() + OFFICE_OFFSET_MINUTES * 60_000);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), 1) - OFFICE_OFFSET_MINUTES * 60_000,
  );
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** The end of a typed day, so "to 2026-12-21" includes that whole day. */
function endOfTypedDay(date: Date): Date {
  return new Date(date.getTime() + 24 * 60 * 60_000 - 1);
}

export function resolvePeriod(searchParams: URLSearchParams, now = new Date()): PeriodRange {
  const raw = (searchParams.get("period") ?? "").trim();
  const from = parseDate(searchParams.get("from"));
  const to = parseDate(searchParams.get("to"));
  const today = startOfOfficeDay(now);

  if (from || to) {
    return {
      preset: "custom",
      from: from ? startOfOfficeDay(from) : null,
      to: to ? endOfTypedDay(to) : null,
    };
  }

  switch (raw as PeriodPreset) {
    case "today":
      return { preset: "today", from: today, to: null };
    case "yesterday":
      return { preset: "yesterday", from: addDays(today, -1), to: new Date(today.getTime() - 1) };
    case "last7":
      return { preset: "last7", from: addDays(today, -6), to: null };
    case "thisMonth":
      return { preset: "thisMonth", from: startOfMonth(now), to: null };
    case "lastMonth": {
      const thisMonth = startOfMonth(now);
      return { preset: "lastMonth", from: startOfMonth(addDays(thisMonth, -1)), to: new Date(thisMonth.getTime() - 1) };
    }
    case "thisYear": {
      const shifted = new Date(now.getTime() + OFFICE_OFFSET_MINUTES * 60_000);
      const start = new Date(Date.UTC(shifted.getUTCFullYear(), 0, 1) - OFFICE_OFFSET_MINUTES * 60_000);
      return { preset: "thisYear", from: start, to: null };
    }
    case "custom":
      return { preset: "custom", from: null, to: null };
    default:
      return { preset: "all", from: null, to: null };
  }
}

/** The Prisma filter for a period, or undefined when the period is unbounded. */
export function periodWhere(range: PeriodRange): { gte?: Date; lte?: Date } | undefined {
  if (!range.from && !range.to) return undefined;
  return {
    ...(range.from ? { gte: range.from } : {}),
    ...(range.to ? { lte: range.to } : {}),
  };
}

/** How the period reads on screen and on paper. */
export function periodLabel(range: PeriodRange, locale: "ar" | "en" = "ar"): string {
  const format = (date: Date) => {
    const shifted = new Date(date.getTime() + OFFICE_OFFSET_MINUTES * 60_000);
    const day = String(shifted.getUTCDate()).padStart(2, "0");
    const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
    return `${day}/${month}/${shifted.getUTCFullYear()}`;
  };
  if (!range.from && !range.to) return locale === "ar" ? "كل الفترات" : "All periods";
  if (range.from && !range.to) return locale === "ar" ? `من ${format(range.from)}` : `From ${format(range.from)}`;
  if (!range.from && range.to) return locale === "ar" ? `حتى ${format(range.to)}` : `Up to ${format(range.to)}`;
  return locale === "ar"
    ? `من ${format(range.from!)} إلى ${format(range.to!)}`
    : `${format(range.from!)} to ${format(range.to!)}`;
}
