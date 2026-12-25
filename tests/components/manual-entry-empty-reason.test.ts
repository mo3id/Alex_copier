// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/context";
import ManualEntryPage from "@/app/(dashboard)/accounting/manual-entry/page";

/**
 * «حفظ القيد» with an empty البيان used to do nothing at all: the button was
 * disabled, so the click landed on a dead control and the screen never said
 * what was missing. The reader now gets a sentence that names البيان and the
 * cursor lands in the field.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/companies")) return { ok: true, json: async () => [{ id: "c1", name: "شركة", nameAr: "شركة" }] } as Response;
    if (url.startsWith("/api/accounts")) {
      return {
        ok: true,
        json: async () => ({ accounts: [{ id: "a1", code: "1000", name: "نقدية", isActive: true }, { id: "a2", code: "2000", name: "دائنون", isActive: true }] }),
      } as Response;
    }
    return { ok: true, json: async () => ({}) } as Response;
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const clickSave = async () => {
  const button = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("حفظ القيد"));
  expect(button).toBeTruthy();
  await act(async () => {
    button!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

describe("the manual entry refuses an empty reason out loud", () => {
  it("names البيان and puts the cursor in it", async () => {
    await act(async () => {
      root.render(createElement(I18nProvider, null, createElement(ManualEntryPage)));
    });
    await act(async () => {
      await Promise.resolve();
    });
    await clickSave();
    expect(container.textContent).toContain("البيان مطلوب");
    const input = container.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    expect(input).toBeTruthy();
    expect(document.activeElement).toBe(input);
  });
});
