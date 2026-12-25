import { describe, expect, it } from "vitest";
import { guides } from "@/lib/guides-content";
import { NAV_LABEL_ROUTE, SCREEN_LABELS_BY_ROUTE } from "@/lib/guide-screen-labels";
import { guideScreenLabels } from "@/lib/guide-screen-match";

/**
 * Every guide has to name the buttons and fields the person will actually see.
 * The names are generated from the screens' own source and the Arabic
 * dictionary, so this test guards two things: that the file is real, and that no
 * name is a raw translation key or an English leftover.
 */
const routeFor = (screens: string[]) =>
  screens.map((screen) => NAV_LABEL_ROUTE[screen.split("←")[0].trim()]).find((path) => path && SCREEN_LABELS_BY_ROUTE[path]);

describe("the guides name the screen's own buttons and fields", () => {
  it("has names for the screens the guides talk about", () => {
    expect(Object.keys(SCREEN_LABELS_BY_ROUTE).length).toBeGreaterThan(20);
    expect(Object.keys(NAV_LABEL_ROUTE).length).toBeGreaterThan(10);
  });

  it("names a real button or field for every guide that names a screen", () => {
    const sections = guides.ar.sections;
    const covered = sections.filter((section) => Boolean(guideScreenLabels(section.screens)));
    // The six without one are the concept guides: «قاعدة الخطوة الواحدة»،
    // «التأكيد قبل أي حذف»، «رسائل خطأ شائعة»، «الأرقام في النظام»، «كل شاشة
    // ولماذا»، و«لوحة الموارد البشرية» (شاشة بلا أزرار). They stay prose-only
    // rather than borrowing another screen's buttons.
    // 105 after the duplicate «expenses» guide was removed (2026-12-24): two
    // guides shared one id, so the page help only ever showed one of them.
    // 106 with «حذف قيد» (2026-12-25), the one documented exception to the
    // no-deleting-entries rule, 107 with the cash-box account link, and 108 with
    // the reversal-pair guide.
    expect(covered.length).toBe(108);
    const missing = sections.filter((section) => !guideScreenLabels(section.screens)).map((section) => section.id);
    expect(missing.sort()).toEqual(
      ["common-errors", "delete-confirmation", "hr-dashboard", "numbers-style", "one-action", "screens-reference"].sort(),
    );
  });

  it("never prints a translation key or a bare code as a name", () => {
    for (const [route, labels] of Object.entries(SCREEN_LABELS_BY_ROUTE)) {
      for (const name of [...labels.buttons, ...labels.fields]) {
        expect(name, route).not.toMatch(/^[a-z]+\.[a-zA-Z.]+$/);
        expect(name.trim().length, route).toBeGreaterThan(0);
        expect(name.length, route).toBeLessThan(60);
      }
    }
  });

  it("prints Arabic names on the Arabic screens", () => {
    const arabic = /[\u0600-\u06FF]/;
    const named = Object.values(SCREEN_LABELS_BY_ROUTE).flatMap((labels) => labels.buttons);
    const withArabic = named.filter((name) => arabic.test(name));
    expect(withArabic.length / Math.max(1, named.length)).toBeGreaterThan(0.9);
  });
});
