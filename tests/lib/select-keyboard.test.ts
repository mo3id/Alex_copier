import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import {
  SELECT_PAGE_STEP,
  SELECT_PANEL_Z,
  clampBelowHeader,
  nearestEnabled,
  panelKeyAction,
  triggerKeyAction,
} from "@/lib/select-keyboard";

/**
 * ت5 and ت15 of the QA round, on the one custom select the app uses.
 *
 * ت5 — the open list could sit under the page header, and its z-index was a
 * number picked by hand that some dialogs already outranked.
 * ت15 — the picker was only half drivable from the keyboard: ArrowUp on the
 * closed field did nothing, Home/End/PageUp/PageDown did nothing, Escape threw
 * the focus onto the page body, and Tab left the list hanging open.
 *
 * The key and geometry rules are plain functions, so every key is walked here
 * without a browser. The last block reads the screens themselves, so a new
 * screen cannot hand-roll its own dropdown or paint over the shared one.
 */

const SRC_DIR = path.join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

describe("ت15 — the closed field answers the keyboard", () => {
  it("opens on the first option with ArrowDown and on the last with ArrowUp", () => {
    expect(triggerKeyAction("ArrowDown", 6, false)).toEqual({ kind: "open", highlight: 0 });
    expect(triggerKeyAction("ArrowUp", 6, false)).toEqual({ kind: "open", highlight: 5 });
  });

  it("opens from Home and End, and toggles on Enter or Space", () => {
    expect(triggerKeyAction("Home", 6, false)).toEqual({ kind: "open", highlight: 0 });
    expect(triggerKeyAction("End", 6, false)).toEqual({ kind: "open", highlight: 5 });
    expect(triggerKeyAction("Enter", 6, false)).toEqual({ kind: "toggle" });
    expect(triggerKeyAction(" ", 6, false)).toEqual({ kind: "toggle" });
  });

  it("clears the field with Backspace or Delete only when it holds a value", () => {
    expect(triggerKeyAction("Backspace", 6, true)).toEqual({ kind: "clear" });
    expect(triggerKeyAction("Delete", 6, true)).toEqual({ kind: "clear" });
    expect(triggerKeyAction("Backspace", 6, false)).toBeNull();
  });

  it("leaves typing and every other key alone", () => {
    expect(triggerKeyAction("a", 6, false)).toBeNull();
    expect(triggerKeyAction("ArrowLeft", 6, false)).toBeNull();
    expect(triggerKeyAction("Tab", 6, false)).toBeNull();
  });

  it("still opens when the list is empty, so the field never looks dead", () => {
    expect(triggerKeyAction("ArrowDown", 0, false)).toEqual({ kind: "open", highlight: 0 });
  });
});

describe("ت15 — the open list answers the keyboard", () => {
  const count = 25;

  it("walks down and up one row at a time, stopping at both ends", () => {
    expect(panelKeyAction("ArrowDown", 0, count)).toEqual({ kind: "move", highlight: 1 });
    expect(panelKeyAction("ArrowUp", 3, count)).toEqual({ kind: "move", highlight: 2 });
    expect(panelKeyAction("ArrowUp", 0, count)).toEqual({ kind: "move", highlight: 0 });
    expect(panelKeyAction("ArrowDown", count - 1, count)).toEqual({
      kind: "move",
      highlight: count - 1,
    });
  });

  it("jumps with Home, End, PageUp and PageDown", () => {
    expect(panelKeyAction("Home", 12, count)).toEqual({ kind: "move", highlight: 0 });
    expect(panelKeyAction("End", 4, count)).toEqual({ kind: "move", highlight: count - 1 });
    expect(panelKeyAction("PageDown", 0, count)).toEqual({
      kind: "move",
      highlight: SELECT_PAGE_STEP,
    });
    expect(panelKeyAction("PageUp", 2, count)).toEqual({ kind: "move", highlight: 0 });
  });

  it("never lands on a row the screen disabled", () => {
    const disabled = (i: number) => i === 1 || i === 2;
    expect(panelKeyAction("ArrowDown", 0, 5, disabled)).toEqual({ kind: "move", highlight: 3 });
    expect(panelKeyAction("ArrowUp", 3, 5, disabled)).toEqual({ kind: "move", highlight: 0 });
    expect(panelKeyAction("End", 0, 5, (i) => i === 4)).toEqual({ kind: "move", highlight: 3 });
  });

  it("picks with Enter only when the highlighted row is selectable", () => {
    expect(panelKeyAction("Enter", 2, count)).toEqual({ kind: "pick" });
    expect(panelKeyAction("Enter", 2, count, (i) => i === 2)).toBeNull();
  });

  it("Escape closes and puts the focus back on the field", () => {
    expect(panelKeyAction("Escape", 0, count)).toEqual({ kind: "close", restoreFocus: true });
  });

  it("Tab closes and lets the focus move on to the next field", () => {
    expect(panelKeyAction("Tab", 0, count)).toEqual({ kind: "close", restoreFocus: false });
  });

  it("Escape and Tab still close an empty list", () => {
    expect(panelKeyAction("Escape", 0, 0)).toEqual({ kind: "close", restoreFocus: true });
    expect(panelKeyAction("Tab", 0, 0)).toEqual({ kind: "close", restoreFocus: false });
    expect(panelKeyAction("ArrowDown", 0, 0)).toBeNull();
  });

  it("nearestEnabled stays inside the list when everything is disabled", () => {
    expect(nearestEnabled(3, 1, 5, () => true)).toBe(3);
    expect(nearestEnabled(9, 1, 5, () => true)).toBe(4);
  });
});

describe("ت5 — the list stays clear of the header and above every dialog", () => {
  it("leaves a list that already opens below the header alone", () => {
    expect(
      clampBelowHeader({ top: 300, height: 210, headerBottom: 81, viewportHeight: 800 }),
    ).toEqual({ top: 300, maxHeight: 210 });
  });

  it("pushes a list that would open over the header down below it", () => {
    const result = clampBelowHeader({
      top: 40,
      height: 210,
      headerBottom: 81,
      viewportHeight: 800,
    });
    expect(result.top).toBe(85);
    expect(result.maxHeight).toBe(210);
  });

  it("caps the height when pushing it down would run off the screen", () => {
    const result = clampBelowHeader({
      top: 40,
      height: 320,
      headerBottom: 81,
      viewportHeight: 300,
    });
    expect(result.top).toBe(85);
    expect(result.maxHeight).toBe(211);
  });

  it("does not squeeze the list into a sliver when there is no room below", () => {
    const result = clampBelowHeader({
      top: 40,
      height: 320,
      headerBottom: 81,
      viewportHeight: 150,
    });
    expect(result).toEqual({ top: 40, maxHeight: 320 });
  });

  it("sits above every overlay the app draws", () => {
    const overlays = sourceFiles(SRC_DIR)
      .filter((file) => !file.endsWith("SearchableSelect.tsx"))
      .flatMap((file) => {
        const text = fs.readFileSync(file, "utf8");
        const found = [
          ...text.matchAll(/z-\[(\d+)\]/g),
          ...text.matchAll(/zIndex:\s*(\d+)/g),
          ...text.matchAll(/\bz-(\d{2,3})\b/g),
        ].map((m) => Number(m[1]));
        return found.map((value) => ({ file: path.relative(process.cwd(), file), value }));
      });

    expect(overlays.length).toBeGreaterThan(0);
    const above = overlays.filter((o) => o.value >= SELECT_PANEL_Z);
    expect(above).toEqual([]);
  });
});

describe("the picker is one shared widget, not a dropdown per screen", () => {
  // Two listboxes exist: the shared picker, and the company filter inside the
  // customer statement, which is a multi-select of checkboxes and cannot use
  // the single-value picker. Both must draw their list on the page body above
  // every overlay — a list drawn inside its own dialog gets clipped by it.
  it("every listbox is drawn on the page body, above every overlay", () => {
    const listboxes = sourceFiles(SRC_DIR).filter((file) =>
      /role="listbox"/.test(fs.readFileSync(file, "utf8")),
    );
    expect(listboxes.length).toBe(2);
    const offenders = listboxes
      .filter((file) => {
        const text = fs.readFileSync(file, "utf8");
        return !text.includes("createPortal") || !text.includes("SELECT_PANEL_Z");
      })
      .map((file) => path.relative(process.cwd(), file));
    expect(offenders).toEqual([]);
  });

  it("the shared picker is a portal above everything, and says so to a screen reader", () => {
    const source = fs.readFileSync(
      path.join(SRC_DIR, "components", "SearchableSelect.tsx"),
      "utf8",
    );
    expect(source).toContain("createPortal");
    expect(source).toContain("zIndex: SELECT_PANEL_Z");
    expect(source).toContain("triggerKeyAction");
    expect(source).toContain("panelKeyAction");
    expect(source).toContain("clampBelowHeader");
    expect(source).toContain('aria-haspopup="listbox"');
    expect(source).toContain("aria-expanded={open}");
    expect(source).toContain("aria-activedescendant");
    expect(source).toContain('role="combobox"');
    expect(source).toContain('role="option"');
    expect(source).toContain('role="status"');
  });

  it("the field with an add button passes its label through to the picker", () => {
    const source = fs.readFileSync(
      path.join(SRC_DIR, "components", "SelectWithAdd.tsx"),
      "utf8",
    );
    expect(source.match(/ariaLabel=/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
