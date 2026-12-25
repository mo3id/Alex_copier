import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * الزر اللي بيفتح فورم مش باين، بيبان كأنه زر ميت.
 *
 * «إضافة حركة مخزون» opened an inline form that renders below the five stat
 * cards, off the bottom of the screen: the click did something, and the person
 * saw nothing, so three real clicks were reported as a dead button. Without
 * that form there is no way to zero a product's stock, which is exactly what
 * the product-archive refusal asks the accountant to do.
 */
const page = fs.readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/inventory/page.tsx"),
  "utf8",
);

describe("the stock movement form can be reached", () => {
  it("opening the form brings it into view", () => {
    expect(page).toContain("const formRef = useRef<HTMLDivElement | null>(null);");
    expect(page).toContain("formRef.current?.scrollIntoView(");
    expect(page).toContain('ref={formRef}');
    expect(page).toContain('id="stock-movement-form"');
  });

  it("the button says whether the form is open", () => {
    expect(page).toContain("aria-expanded={showForm}");
    expect(page).toContain('aria-controls="stock-movement-form"');
    expect(page).toContain('t("ui.closeTheMovementForm")');
  });

  it("a stock adjustment has its own way in, opened on the increase type", () => {
    expect(page).toContain('openMovementForm("ADJUSTMENT_IN")');
    expect(page).toContain('t("ui.stockAdjustment")');
    expect(page).toContain("const openMovementForm = (movementType?: string) => {");
  });

  it("both movement types the refusal can ask for are offered", () => {
    expect(page).toContain("ADJUSTMENT: t(");
    expect(page).toContain("ADJUSTMENT_IN: t(");
  });
});
