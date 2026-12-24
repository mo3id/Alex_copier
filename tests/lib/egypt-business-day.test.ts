import { afterEach, describe, expect, it, vi } from "vitest";
import { egyptDayStart, egyptTodayISO, formatEgyptDateISO, isAfterEgyptToday } from "@/lib/datetime";

/**
 * A date is a calendar day, and the day is Cairo's.
 *
 * Between midnight and 02:00 in Cairo the server's UTC clock is still on
 * yesterday. Read that way, a document created at 00:30 was dated the day
 * before, and a workshop movement dated today was refused as "future" — the
 * two complaints that came in from the late shift.
 */

afterEach(() => {
  vi.useRealTimers();
});

/** A moment given as Cairo wall clock, turned into the instant it stands for. */
function cairo(hour: number, minute: number, day = 25): Date {
  // December: Egypt is UTC+2.
  return new Date(Date.UTC(2026, 11, day, hour - 2, minute));
}

describe("the business day in Cairo", () => {
  it("is the same calendar day at 00:30 and at 23:30 Cairo time", () => {
    expect(egyptTodayISO(cairo(0, 30))).toBe("2026-12-25");
    expect(egyptTodayISO(cairo(23, 30))).toBe("2026-12-25");
    // The UTC clock says otherwise at 00:30, which is exactly the trap.
    expect(cairo(0, 30).toISOString().slice(0, 10)).toBe("2026-12-24");
  });

  it("accepts today's date and refuses tomorrow's, at 00:30 Cairo", () => {
    const atHalfPastMidnight = cairo(0, 30);
    expect(isAfterEgyptToday("2026-12-25", atHalfPastMidnight)).toBe(false);
    expect(isAfterEgyptToday("2026-12-26", atHalfPastMidnight)).toBe(true);
    expect(isAfterEgyptToday("2026-12-24", atHalfPastMidnight)).toBe(false);
  });

  it("accepts today's date and refuses tomorrow's, at 23:30 Cairo", () => {
    const lateEvening = cairo(23, 30);
    expect(isAfterEgyptToday("2026-12-25", lateEvening)).toBe(false);
    expect(isAfterEgyptToday("2026-12-26", lateEvening)).toBe(true);
  });

  it("stores a date-only value so the same calendar day reads back", () => {
    // Whatever the server's own timezone, the day survives the round trip.
    expect(formatEgyptDateISO(egyptDayStart("2026-12-25"))).toBe("2026-12-25");
    expect(formatEgyptDateISO(egyptDayStart("2026-01-01"))).toBe("2026-01-01");
    expect(egyptDayStart("2026-12-25").toISOString()).toBe("2026-12-24T22:00:00.000Z");
  });
});
