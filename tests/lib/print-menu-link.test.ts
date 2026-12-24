import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = readFileSync(join(process.cwd(), "src/components/PrintMenu.tsx"), "utf8");

/**
 * The print menu must open the print page the way a link does.
 *
 * Two defects came from this one control: a `window.open` that was blocked or
 * dropped, and an anchor that was unmounted inside its own click handler, which
 * left a blank tab. Both are pinned here so neither comes back.
 */
describe("print menu", () => {
  it("never calls window.open", () => {
    expect(source).not.toContain("window.open");
  });

  it("renders a real anchor per format, with the document url", () => {
    expect(source).toContain('href={`/print/${type}/${encodeURIComponent(id)}?format=${format}');
    expect(source).toContain('target="_blank"');
  });

  it("does not unmount the anchor in the click that follows it", () => {
    // `onClick={() => setPos(null)}` removed the element before navigation.
    expect(source).not.toMatch(/onClick=\{\(\) => setPos\(null\)\}/);
    expect(source).toContain("setTimeout(() => setPos(null), 0)");
  });
});
