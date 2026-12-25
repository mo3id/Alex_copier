import { startOfEgyptDay } from "@/lib/datetime";

/**
 * The period a report was asked for, as Cairo days.
 *
 * The reports are read by an office that counts days in Cairo and a server that
 * runs in UTC, so a bare date parsed on the server sits two hours off: a 00:30
 * row falls into the previous day. `from` starts at the Cairo midnight of that
 * day and `to` ends at the next one.
 */
export function reportDateRange(searchParams: URLSearchParams): { from?: Date; to?: Date } {
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const range: { from?: Date; to?: Date } = {};
  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) range.from = startOfEgyptDay(new Date(`${from}T12:00:00Z`));
  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    range.to = new Date(startOfEgyptDay(new Date(`${to}T12:00:00Z`)).getTime() + 24 * 60 * 60 * 1000);
  }
  return range;
}
