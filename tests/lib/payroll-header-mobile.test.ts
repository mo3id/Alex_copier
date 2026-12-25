import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");

/**
 * The payroll header row on a phone (390×844).
 *
 * The heading and the three actions shared one row, so "كشف استثنائي" was cut
 * off by the screen edge and "احتساب كشف جديد" broke into three lines inside a
 * narrow button. The heading takes its own line, the actions stack full width,
 * and no action label is allowed to wrap.
 */
describe("the payroll runs header on a phone", () => {
  const actionsStart = source.indexOf("ui.calculateANewRun");
  const headingStart = source.indexOf("ui.runsAndMonthlyPayrollSheets");
  const rowStart = source.lastIndexOf("<div className=\"flex flex-col gap-3 sm:flex-row", actionsStart);

  it("keeps the heading on its own line above the actions", () => {
    expect(headingStart).toBeGreaterThan(0);
    expect(rowStart).toBeGreaterThan(0);
    expect(rowStart).toBeLessThan(headingStart);
    expect(source.slice(rowStart, rowStart + 120)).toContain("flex-col");
    expect(source.slice(rowStart, rowStart + 120)).toContain("sm:flex-row");
  });

  it("stacks the actions full width on a phone and returns them to a row from sm up", () => {
    const actions = source.slice(rowStart, actionsStart + 200);
    expect(actions).toContain("grid w-full grid-cols-1");
    expect(actions).toContain("sm:flex");
    expect(actions).toContain("sm:w-auto");
  });

  it("gives each action the full width and never lets its label wrap or clip", () => {
    for (const key of ["ui.calculateANewRun", "ui.exceptionalRun"]) {
      const at = source.indexOf(key);
      const open = source.lastIndexOf("<button", at);
      const tag = source.slice(open, at);
      expect(tag).toContain("w-full");
      expect(tag).toContain("justify-center");
      expect(tag).toContain("whitespace-nowrap");
      expect(tag).toContain("sm:w-auto");
    }
  });
});
