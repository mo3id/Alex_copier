import { describe, expect, it } from "vitest";
import { parseDateInput, parseDayStart, parseDayEnd } from "@/lib/date-input";

/**
 * Two real error reports from 22/12 came from a date that reached Prisma as a
 * string, and a list filter that reached it as an Invalid Date. Both are 500s
 * the screen could not explain, so the parsing is locked down here.
 */
describe("a date from a form becomes a Date or is refused", () => {
  it("reads a date-only field as the start of that day", () => {
    const parsed = parseDateInput("2026-12-21");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value?.toISOString()).toBe("2026-12-21T00:00:00.000Z");
  });

  it("reads a full timestamp as it stands", () => {
    const parsed = parseDateInput("2026-12-21T15:30:00.000Z");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value?.toISOString()).toBe("2026-12-21T15:30:00.000Z");
  });

  it("treats an empty field as no date, not as an error", () => {
    expect(parseDateInput("")).toEqual({ ok: true, value: null });
    expect(parseDateInput(null)).toEqual({ ok: true, value: null });
    expect(parseDateInput(undefined)).toEqual({ ok: true, value: null });
  });

  it("refuses text that is not a date", () => {
    expect(parseDateInput("21/12/2026").ok).toBe(false);
    expect(parseDateInput("كلام").ok).toBe(false);
  });
});

describe("a day filter that cannot be read does not kill the list", () => {
  it("drops an unreadable bound instead of passing an Invalid Date to the database", () => {
    expect(parseDayStart("21/12/2026")).toBeNull();
    expect(parseDayEnd("not-a-date")).toBeNull();
  });

  it("bounds the day in Cairo, not in UTC", () => {
    // These used to be UTC day ends, which put the office's first two morning
    // hours on the previous day: a receipt at 00:57 Cairo on the 25th is stored
    // at 22:57Z on the 24th and fell outside "from the 25th".
    expect(parseDayStart("2026-12-21")?.toISOString()).toBe("2026-12-20T22:00:00.000Z");
    expect(parseDayEnd("2026-12-21")?.toISOString()).toBe("2026-12-21T21:59:59.999Z");
  });

  it("does not stretch a full timestamp to the end of its day", () => {
    expect(parseDayEnd("2026-12-21T10:00:00.000Z")?.toISOString()).toBe("2026-12-21T10:00:00.000Z");
  });
});
