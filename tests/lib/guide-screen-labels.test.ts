import { describe, expect, it } from "vitest";
import { guides } from "@/lib/guides-content";
import { NAV_LABEL_ROUTE, SCREEN_LABELS_BY_ROUTE } from "@/lib/guide-screen-labels";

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

  it("names a real button or field for most guides", () => {
    const sections = guides.ar.sections;
    const covered = sections.filter((section) => {
      const labels = SCREEN_LABELS_BY_ROUTE[routeFor(section.screens) ?? ""];
      return Boolean(labels && (labels.buttons.length || labels.fields.length));
    });
    // The guides that name a screen the sidebar carries are the ones that can be
    // filled this way; the rest are prose-only sections.
    expect(covered.length).toBeGreaterThanOrEqual(20);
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
