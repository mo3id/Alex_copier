import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كل يوم مفتوح لازم يتفتح.
 *
 * The tester could not reach a workshop day that was open but was not today:
 * the days table showed «عرض» as text that looks like a button, and the list of
 * days left open offered only «إقفال هذا اليوم». A day that is still open is
 * still being worked on, so its movements have to be reachable — to confirm, to
 * reverse, and to delete — from wherever the day is named.
 */
const page = fs.readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/workshop-daily/page.tsx"),
  "utf8",
);

describe("a workshop day that is open can be opened", () => {
  it("the days table's «عرض» is an action, not a label", () => {
    // It was a <span> dressed as a button, so clicking it did nothing at all.
    const span = /<span[^>]*>\s*<Eye size=\{14\}[^>]*\/>\{t\("workshopDaily\.viewDay"\)\}\s*<\/span>/;
    expect(span.test(page)).toBe(false);
    const button = /<button[^>]*onClick=\{\(e\) => \{\s*e\.stopPropagation\(\);\s*openDayDetails\(b\.id\);/;
    expect(button.test(page)).toBe(true);
  });

  it("a day left open behind today can be opened, not only closed", () => {
    // The red list used to carry one button per day: close it.
    const leftOpen = page.slice(page.indexOf("workshopDaily.leftOpenDays"), page.indexOf("grid grid-cols-2 gap-3 lg:grid-cols-4"));
    expect(leftOpen).toContain("openDayDetails(d.id)");
    expect(leftOpen).toContain("openCloseForm(d.id, d.totals)");
  });

  it("every movement in the opened day carries its actions", () => {
    // Confirm, reverse, edit and delete are rendered from the day's own rows.
    expect(page).toContain("{renderTxActions(tx)}");
  });

  it("does not invite a second reversal of a movement reversed on the opened day", () => {
    // The set was built from the current day only, so another open day's
    // already-reversed movement still showed «عكس».
    expect(page).toContain("...(dayDetail?.transactions ?? [])");
  });

  it("reloads the opened day after a movement changes there", () => {
    const confirms = page.split("reloadDay()").length - 1;
    expect(confirms).toBeGreaterThanOrEqual(4);
  });
});
