import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toDisplayDate, toIsoDate } from "@/components/DateField";

/**
 * Every date on screen reads day/month/year.
 *
 * A native `<input type="date">` shows the date in the browser's own order, so
 * the purchase order, the employee form and the treasury voucher showed
 * 12/24/2026 while the rest of the app showed 24/12/2026. For an Egyptian
 * accountant the day-first order is the only one they read correctly.
 *
 * Every date field is now `DateField`, which speaks dd/mm/yyyy and gives back
 * the ISO date the app stores. This fails if a native date input comes back, or
 * if the two-way conversion ever stops round-tripping.
 */

function tsxFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) tsxFiles(path, found);
    else if (entry.endsWith(".tsx")) found.push(path);
  }
  return found;
}

describe("dates read day/month/year", () => {
  it("no screen uses a native date input", () => {
    const offenders = tsxFiles("src")
      .filter((path) => !path.endsWith("components/DateField.tsx"))
      .filter((path) => readFileSync(path, "utf8").includes('type="date"'));
    expect(offenders).toEqual([]);
  });

  it("reads a stored date as day/month/year", () => {
    expect(toDisplayDate("2026-12-24")).toBe("24/12/2026");
    expect(toDisplayDate("2026-01-02")).toBe("02/01/2026");
    expect(toDisplayDate("")).toBe("");
    expect(toDisplayDate("not a date")).toBe("");
  });

  it("reads what a person types back to the stored date", () => {
    expect(toIsoDate("24/12/2026")).toBe("2026-12-24");
    expect(toIsoDate("2/1/2026")).toBe("2026-01-02");
    expect(toIsoDate("")).toBe("");
  });

  it("the calendar button is there, named, and opens the browser's picker", () => {
    // The accountants pick a date from a calendar; typing stays available for
    // anyone who prefers it, and both end up as a day-first value.
    const field = readFileSync("src/components/DateField.tsx", "utf8");
    expect(field).toContain("showPicker()");
    expect(field).toContain('<button');
    expect(field).toContain('type="button"');
    expect(field).toContain('aria-label={t("common.openCalendar")}');
    // The picker itself is the native one, so a phone gets its own date sheet.
    expect(field).toContain('type="date"');
  });

  it("refuses a day that does not exist instead of rolling it over", () => {
    expect(toIsoDate("31/02/2026")).toBeNull();
    expect(toIsoDate("32/01/2026")).toBeNull();
    expect(toIsoDate("01/13/2026")).toBeNull();
    expect(toIsoDate("2026-12-24")).toBeNull();
  });
});
