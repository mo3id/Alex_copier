import { describe, expect, it } from "vitest";
import { lateMinutesFor } from "@/lib/attendance-late";

// Cairo is UTC+2 in winter. A 09:00 shift start on 2026-01-15 is 07:00Z.
const winterMorning = (hhmm: string) => new Date(`2026-01-15T${hhmm}:00Z`);

describe("late minutes from the shift", () => {
  const shift = { startTime: "09:00", gracePeriod: 15 };

  it("counts the minutes past the start plus the grace", () => {
    // 07:30Z is 09:30 in Cairo: 30 minutes late, minus 15 grace = 15.
    expect(lateMinutesFor(winterMorning("07:30"), shift)).toBe(15);
  });

  it("gives zero inside the grace window and before the start", () => {
    expect(lateMinutesFor(winterMorning("07:10"), shift)).toBe(0);
    expect(lateMinutesFor(winterMorning("06:00"), shift)).toBe(0);
  });

  it("has no number when there is no punch or no shift", () => {
    expect(lateMinutesFor(null, shift)).toBeNull();
    expect(lateMinutesFor(winterMorning("07:30"), null)).toBeNull();
    expect(lateMinutesFor(winterMorning("07:30"), { startTime: "", gracePeriod: 0 })).toBeNull();
  });
});
