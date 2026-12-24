import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { guides } from "@/lib/guides-content";
import { START_HERE } from "@/lib/guides-start-here";

/**
 * The «ابدأ من هنا» tiles dropped a word into the search box: «فاتورة بيع» gave
 * four explanations, «مرتجع مبيعات» searched for «مرتجع» alone and gave twenty,
 * and the page promises one. A tile now names the guide it opens.
 */
const page = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/guides/page.tsx"), "utf8");

describe("شرائح «ابدأ من هنا»", () => {
  it("كل شريحة بتشاور على شرح موجود في العربي والإنجليزي", () => {
    for (const locale of ["ar", "en"] as const) {
      const ids = new Set(guides[locale].sections.map((section) => section.id));
      for (const task of START_HERE[locale].tasks) {
        expect(task.ids.length, `${locale}: ${task.label}`).toBeGreaterThan(0);
        for (const id of task.ids) {
          expect(ids.has(id), `${locale}: ${task.label} → ${id}`).toBe(true);
        }
      }
    }
  });

  it("الشريحة بتفتح الشرح بدل ما تحط كلمة في البحث", () => {
    expect(page).toContain("setFocusedIds(task.ids);");
    expect(page).not.toContain("setQuery(task.term);");
    expect(page).toContain("if (focusedIds && focusedIds.length > 0) {");
    expect(page).toContain("focusedIds.includes(section.id)");
  });

  it("في طريق رجوع لكل الشروحات", () => {
    expect(page).toContain('t("guides.backToAll")');
    expect(page).toContain("setFocusedIds(null)");
    for (const locale of ["ar", "en"]) {
      const messages = JSON.parse(fs.readFileSync(path.join(process.cwd(), `src/i18n/${locale}.json`), "utf8")) as {
        guides: Record<string, string>;
      };
      expect(messages.guides.showingOne, locale).toBeTruthy();
      expect(messages.guides.backToAll, locale).toBeTruthy();
    }
  });
});
