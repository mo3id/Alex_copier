import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * «44,450ج.م» على كروت الإجماليات بينما الجدول تحتها يقول «8,500 ج.م»: القوالب
 * اللي بتركّب الرقم مع الوحدة كانت بتلزقها. الكروت بتاخد نصها من نفس القوالب
 * (ui.p1Egp*, ui.totalP1Egp، …)، فالحماية هنا: أي قالب فيه «ج.م» أو EGP لازم
 * يكون قبله مسافة.
 */
const CATALOGS = ["ar", "en"] as const;

type Catalog = Record<string, Record<string, unknown>>;

const messages = (lang: string): Array<{ key: string; value: string }> => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), `src/i18n/${lang}.json`), "utf8"),
  ) as Catalog;
  const out: Array<{ key: string; value: string }> = [];
  for (const [namespace, group] of Object.entries(catalog)) {
    if (!group || typeof group !== "object") continue;
    for (const [key, value] of Object.entries(group)) {
      if (typeof value === "string") out.push({ key: `${namespace}.${key}`, value });
    }
  }
  return out;
};

describe("الوحدة في الكروت والملخصات", () => {
  for (const lang of CATALOGS) {
    it(`${lang}: the currency always has a space before it`, () => {
      const glued = messages(lang)
        .filter(({ value }) => /[^\s(]ج\.م/.test(value) || /[^\s(]EGP/.test(value))
        .map(({ key, value }) => `${key}: ${value}`);
      expect(glued).toEqual([]);
    });
  }

  it("no component glues the currency onto a number", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const relative = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(relative);
        else if (/\.(tsx?|ts)$/.test(entry.name)) files.push(relative);
      }
    };
    walk("src");
    const glued = files.filter((file) => {
      const source = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      return /\}ج\.م/.test(source) || /\}\s*\+\s*"ج\.م"/.test(source);
    });
    expect(glued).toEqual([]);
  });

  it("the summary cards read from those templates", () => {
    const balances = fs.readFileSync(
      path.join(process.cwd(), "src/app/(dashboard)/customers/balances/page.tsx"),
      "utf8",
    );
    expect(balances).toContain('t("ui.p1Egp_2"');
  });
});
