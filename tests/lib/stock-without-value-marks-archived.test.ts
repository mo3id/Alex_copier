import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A stock row whose product left the catalogue is not the same as a row waiting
 * for its opening entry: nobody can sell it, and no product screen shows it. The
 * report has to say which one the reader is looking at.
 */
const loader = readFileSync("src/lib/reports.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/reports/stock-without-value/page.tsx", "utf8");

describe("stock without book value names the archived product", () => {
  it("the loader reads whether the product is still in the catalogue", () => {
    expect(loader).toContain("purchasePrice: true, isActive: true");
    expect(loader).toContain("productArchived: !row.product || row.product.isActive === false");
  });

  it("the row shows the badge, and the export says it in words", () => {
    expect(page).toContain("صنف مؤرشف — مش في الكتالوج");
    expect(page).toContain("Archived — not in the catalogue");
    expect(page).toContain("(مؤرشف)");
  });
});
