import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * التصدير ما يحوّلش «مفيش بيانات» لصفر.
 *
 * The engineer performance export wrote 0 where the screen showed «—» for an
 * average rating with no ratings. A manager reading the file sees a zero
 * average and believes it.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/reports/engineers/page.tsx"), "utf8");

describe("the engineer performance export", () => {
  it("writes the same placeholder the screen shows when there are no ratings", () => {
    expect(page).toContain('exportValue: (r) => (r.avgRating > 0 ? Math.round(r.avgRating * 10) / 10 : "—")');
  });
});
