import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { startOfEgyptDay } from "@/lib/datetime";

/**
 * The audit log is the record an accountant goes back to. Its date filter was
 * parsed on the server, so the window sat two hours off the Cairo day the office
 * picked (a 00:30 Cairo row fell into the previous day).
 *
 * The stored rows were always right: createdAt is UTC and the screen prints it
 * in the viewer's browser timezone.
 */
describe("سجل التعديلات — فلتر اليوم بيتحسب بتوقيت القاهرة", () => {
  it("starts the day at Cairo midnight, not the server's", () => {
    expect(startOfEgyptDay(new Date("2026-12-23T12:00:00Z")).toISOString()).toBe("2026-12-22T22:00:00.000Z");
  });

  it("keeps the whole Cairo day in the window", () => {
    const from = startOfEgyptDay(new Date("2026-12-23T12:00:00Z"));
    const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
    const first = new Date("2026-12-22T22:30:00Z");
    const last = new Date("2026-12-23T21:30:00Z");
    expect(first.getTime()).toBeGreaterThanOrEqual(from.getTime());
    expect(last.getTime()).toBeLessThan(to.getTime());
  });

  it("the route uses it for both ends", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/audit-log/route.ts"), "utf8");
    expect(route).toContain('createdAt.gte = startOfEgyptDay(new Date(`${from}T12:00:00Z`))');
    expect(route).toContain('createdAt.lt = new Date(startOfEgyptDay(new Date(`${to}T12:00:00Z`)).getTime()');
    expect(route).not.toContain('new Date(`${from}T00:00:00`)');
  });
});
