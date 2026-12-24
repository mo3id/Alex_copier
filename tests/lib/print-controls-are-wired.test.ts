import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كل زرار طباعة بيوصل لحاجة.
 *
 * The print button inside a contract row did nothing: a click produced no
 * request, no tab, no print and no navigation, while the page-level print
 * worked. A dead control teaches the reader to distrust the working ones, so
 * every print control is checked here: the component that renders it must point
 * at a route that exists, and a print icon must sit on something that acts.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const sources = [...walk("src/app"), ...walk("src/components")].map((rel) => ({
  rel,
  text: fs.readFileSync(path.join(process.cwd(), rel), "utf8"),
}));

describe("every print control has something behind it", () => {
  it("every row print menu points at a document type the print route serves", () => {
    const usages = sources.flatMap(({ rel, text }) =>
      [...text.matchAll(/<PrintMenu\s+type="([a-zA-Z]+)"/g)].map((m) => ({ rel, type: m[1] })),
    );
    expect(usages.length).toBeGreaterThan(0);
    const invoiceRoute = fs.readFileSync(path.join(process.cwd(), "src/app/api/invoices/route.ts"), "utf8");
    for (const { rel, type } of usages) {
      expect(invoiceRoute, `${rel} prints type "${type}" that the document route does not build`).toContain(`type === "${type}"`);
    }
  });

  it("the document page exists for every printed type", () => {
    expect(fs.existsSync(path.join(process.cwd(), "src/app/print/[type]/[id]/route.ts"))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "src/app/print/voucher/[id]/route.ts"))).toBe(true);
  });

  it("the row print menu is a link to the print page, not a script", () => {
    const menu = fs.readFileSync(path.join(process.cwd(), "src/components/PrintMenu.tsx"), "utf8");
    expect(menu).toContain("href={`/print/${type}/${encodeURIComponent(id)}");
    expect(menu).toContain('target="_blank"');
  });

  it("the menu cannot close itself in the moment it opens", () => {
    // The trigger sits in a wide table: clicking it scrolls the row into view,
    // and a capture-phase scroll listener dismissed the menu before the pointer
    // could reach an item. The open has to survive its own scroll.
    const menu = fs.readFileSync(path.join(process.cwd(), "src/components/PrintMenu.tsx"), "utf8");
    expect(menu).toContain("const openedAt = Date.now();");
    expect(menu).toContain("if (openedNear()) return;");
  });

  it("a print icon never sits on a button that does nothing", () => {
    const dead: string[] = [];
    for (const { rel, text } of sources) {
      for (const match of text.matchAll(/<Printer\b/g)) {
        const before = text.slice(0, match.index);
        const openButton = before.lastIndexOf("<button");
        const openAnchor = before.lastIndexOf("<a ");
        const component = before.lastIndexOf("<RowAction");
        const nearest = Math.max(openButton, openAnchor, component);
        if (nearest < 0) continue;
        // The opening tag of whatever holds the icon.
        const tagStart = text.indexOf(">", nearest);
        const tag = text.slice(nearest, tagStart + 1);
        const acts = /onClick=|href=|onSubmit=/.test(tag) || component === nearest;
        if (!acts) dead.push(`${rel}: ${tag.slice(0, 60)}`);
      }
    }
    expect(dead).toEqual([]);
  });
});
