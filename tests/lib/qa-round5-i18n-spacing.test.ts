import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * «اتحفظ تعديلالعميل»: a placeholder glued to the word after it. The value
 * dropped in was «تعديل», so the sentence ran together with no space. Every
 * message is checked here, not just the four that showed it.
 */
const LETTER = "A-Za-z\\u0621-\\u064A\\u066E-\\u06D3\\u06FA-\\u06FF";
const GLUED_AFTER = new RegExp(`\\{\\w+\\}(?=[${LETTER}])`);
const GLUED_BEFORE = new RegExp(`(?<=[${LETTER}])\\{\\w+\\}`);

type Catalog = Record<string, Record<string, unknown>>;

const read = (lang: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), `src/i18n/${lang}.json`), "utf8")) as Catalog;

const everyMessage = (catalog: Catalog) => {
  const out: Array<{ key: string; value: string }> = [];
  for (const [namespace, group] of Object.entries(catalog)) {
    if (!group || typeof group !== "object") continue;
    for (const [key, value] of Object.entries(group)) {
      if (typeof value === "string") out.push({ key: `${namespace}.${key}`, value });
    }
  }
  return out;
};

describe("كل رسالة فيها متغير لازم يكون حواليه مسافة", () => {
  for (const lang of ["ar", "en"]) {
    it(`${lang}: no placeholder is glued to a word`, () => {
      const glued = everyMessage(read(lang))
        .filter(({ value }) => GLUED_AFTER.test(value) || GLUED_BEFORE.test(value))
        .map(({ key, value }) => `${key}: ${value}`);
      expect(glued).toEqual([]);
    });
  }

  it("the four that showed it read right now", () => {
    const ar = read("ar").ui;
    expect(ar.savedP1TheCustomerP2).toBe("اتحفظ {p1} العميل «{p2}» — ظاهر دلوقتي في القائمة");
    expect(ar.savedP1TheItemP2).toContain("{p1} الصنف");
    expect(ar.savedP1TheEmployeeP2).toContain("{p1} الموظف");
    expect(ar.savedP1P2ItIs).toContain("{p1} {p2}");
  });

  it("a placeholder that stands for nothing leaves one space, not two", () => {
    const context = fs.readFileSync(path.join(process.cwd(), "src/i18n/context.tsx"), "utf8");
    expect(context).toContain('filled.replace(/[ \\t]{2,}/g, " ").trim()');
  });
});
