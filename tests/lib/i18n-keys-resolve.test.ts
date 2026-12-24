import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * لا مفتاح ترجمة بيوصل للمستخدم.
 *
 * Two raw keys ("ui.theSettlementIsDeleted" and
 * "ui.nothingWasPostedYetSoNothingIsReversed") were printed inside a financial
 * warning, in the delete dialog of the settlement screen. A missing translation
 * is invisible in the code and loud on the screen, so this walks every screen
 * and every component and refuses a key that has no Arabic value.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function lookup(catalogue: unknown, key: string): string | null {
  let cursor: unknown = catalogue;
  for (const part of key.split(".")) {
    if (typeof cursor !== "object" || cursor === null) return null;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return typeof cursor === "string" ? cursor : null;
}

const ar = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/i18n/ar.json"), "utf8")) as unknown;

describe("every translation key used on a screen has Arabic text", () => {
  it("no screen or component asks for a key the catalogue does not hold", () => {
    const missing = new Map<string, string[]>();
    for (const file of walk(path.join(process.cwd(), "src"))) {
      const source = fs.readFileSync(file, "utf8");
      // t("section.key") and t('section.key') — a key built at runtime cannot be
      // checked here, and those are already typed strings in their own maps.
      for (const match of source.matchAll(/\bt\(\s*["']([A-Za-z0-9_]+\.[A-Za-z0-9_.]+)["']/g)) {
        const key = match[1];
        const value = lookup(ar, key);
        if (value === null || value.trim() === "") {
          const files = missing.get(key) ?? [];
          files.push(path.relative(process.cwd(), file));
          missing.set(key, files);
        }
      }
    }
    expect([...missing.entries()]).toEqual([]);
  });

  it("English carries the same keys as Arabic, so the catalogue cannot drift", () => {
    const en = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/i18n/en.json"), "utf8")) as Record<string, unknown>;
    const arTree = ar as Record<string, unknown>;
    const flatten = (node: unknown, prefix = ""): string[] => {
      if (typeof node !== "object" || node === null) return [];
      return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
        typeof value === "string" ? [`${prefix}${key}`] : flatten(value, `${prefix}${key}.`),
      );
    };
    const arKeys = new Set(flatten(arTree));
    const missingInEn = [...arKeys].filter((key) => lookup(en, key) === null);
    expect(missingInEn).toEqual([]);
  });
});
