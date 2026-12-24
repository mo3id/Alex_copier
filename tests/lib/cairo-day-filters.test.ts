import { describe, expect, it } from "vitest";
import { egyptDayEnd, egyptDayStart } from "@/lib/datetime";
import { parseDayEnd, parseDayStart } from "@/lib/date-input";
import { periodWhere, resolvePeriod } from "@/lib/accounting/period-range";

/**
 * A day filter is a Cairo day, not a UTC one.
 *
 * The tester read a receipt created at 00:57 on 25/12 straight off the API and
 * saw 2026-12-24: the row is stored at 22:57Z on the 24th, which is the right
 * instant for 25/12 in Cairo. The storage was never wrong — the filters were.
 * A window that started at 00:00Z on the 25th began at 02:00 Cairo, so the
 * receipt fell outside its own day in the treasury statement, the treasury and
 * sales lists, the settlements, the company report and the purchases feed.
 */

/** The receipt the tester reported, exactly as the database holds it. */
const RECEIPT_AT_0057_CAIRO = new Date("2026-12-24T22:57:16.745Z");

describe("the ends of a Cairo day", () => {
  it("starts a December day at 22:00Z the evening before", () => {
    expect(egyptDayStart("2026-12-25").toISOString()).toBe("2026-12-24T22:00:00.000Z");
  });

  it("ends a December day at 21:59:59.999Z, not at the UTC end of the day", () => {
    expect(egyptDayEnd("2026-12-25").toISOString()).toBe("2026-12-25T21:59:59.999Z");
  });

  it("leaves no gap and no overlap between one day and the next", () => {
    const end = egyptDayEnd("2026-12-25").getTime();
    const nextStart = egyptDayStart("2026-12-26").getTime();
    expect(nextStart - end).toBe(1);
  });

  it("follows the summer offset as well, when Egypt is UTC+3", () => {
    // July: Egypt is UTC+3, so a day starts at 21:00Z the evening before.
    expect(egyptDayStart("2026-07-15").toISOString()).toBe("2026-07-14T21:00:00.000Z");
    expect(egyptDayEnd("2026-07-15").toISOString()).toBe("2026-07-15T20:59:59.999Z");
  });
});

describe("the day filters the screens send", () => {
  it("keeps a 00:57 Cairo receipt inside the 25th", () => {
    const from = parseDayStart("2026-12-25")!;
    const to = parseDayEnd("2026-12-25")!;
    expect(RECEIPT_AT_0057_CAIRO.getTime()).toBeGreaterThanOrEqual(from.getTime());
    expect(RECEIPT_AT_0057_CAIRO.getTime()).toBeLessThanOrEqual(to.getTime());
  });

  it("keeps it out of the 24th, where the UTC clock would have put it", () => {
    const to = parseDayEnd("2026-12-24")!;
    expect(RECEIPT_AT_0057_CAIRO.getTime()).toBeGreaterThan(to.getTime());
  });

  it("does not pull the next Cairo morning into a day that ends on the 25th", () => {
    // 01:30 Cairo on the 26th — stored at 23:30Z on the 25th.
    const earlyNextDay = new Date("2026-12-25T23:30:00.000Z");
    expect(earlyNextDay.getTime()).toBeGreaterThan(parseDayEnd("2026-12-25")!.getTime());
  });

  it("reads a full timestamp bound as the instant it already is", () => {
    const bound = parseDayStart("2026-12-25T09:00:00.000Z")!;
    expect(bound.toISOString()).toBe("2026-12-25T09:00:00.000Z");
  });
});

describe("a report period typed as a range", () => {
  it("covers the 00:57 Cairo receipt on both ends of 25/12", () => {
    const range = resolvePeriod(new URLSearchParams("from=2026-12-25&to=2026-12-25"));
    const where = periodWhere(range)!;
    expect(where.gte!.toISOString()).toBe("2026-12-24T22:00:00.000Z");
    expect(where.lte!.toISOString()).toBe("2026-12-25T21:59:59.999Z");
    expect(RECEIPT_AT_0057_CAIRO.getTime()).toBeGreaterThanOrEqual(where.gte!.getTime());
    expect(RECEIPT_AT_0057_CAIRO.getTime()).toBeLessThanOrEqual(where.lte!.getTime());
  });

  it("ends a typed day at Cairo midnight, not two hours into the next one", () => {
    const where = periodWhere(resolvePeriod(new URLSearchParams("to=2026-12-25")))!;
    expect(where.lte!.toISOString()).toBe("2026-12-25T21:59:59.999Z");
  });
});
