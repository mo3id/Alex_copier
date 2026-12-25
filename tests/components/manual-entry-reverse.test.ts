// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/context";
import ManualEntryPage from "@/app/(dashboard)/accounting/manual-entry/page";

/**
 * A journal entry is corrected by a reversing entry, never by editing it. The
 * journal sends the reader here with ?reverse=<id>, and the screen has to come
 * back filled with the same accounts and the debit and credit swapped — with the
 * reason already saying which entry it reverses.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  window.history.pushState({}, "", "/accounting/manual-entry?reverse=entry-1&company=c1");
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/companies")) return { ok: true, json: async () => [{ id: "c1", name: "شركة", nameAr: "شركة" }] } as Response;
    if (url.startsWith("/api/accounts")) {
      return { ok: true, json: async () => ({ accounts: [{ id: "a1", code: "1000", name: "نقدية", isActive: true }, { id: "a2", code: "2000", name: "دائنون", isActive: true }] }) } as Response;
    }
    if (url.startsWith("/api/accounting/journal")) {
      return {
        ok: true,
        json: async () => ({
          entry: {
            entryNumber: "JE-2026-TEST",
            description: "قيد اختبار",
            date: "2026-12-24T00:00:00.000Z",
            items: [
              { account: { id: "a1", code: "1000", name: "نقدية" }, debit: 300, credit: 0 },
              { account: { id: "a2", code: "2000", name: "دائنون" }, debit: 0, credit: 300 },
            ],
          },
        }),
      } as Response;
    }
    return { ok: true, json: async () => ({}) } as Response;
  }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  window.history.pushState({}, "", "/");
});

describe("the journal hands a reversing entry to the manual screen", () => {
  it("fills the same accounts with the debit and credit swapped", async () => {
    await act(async () => {
      root.render(createElement(I18nProvider, null, createElement(ManualEntryPage)));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const reasonBox = container.querySelector<HTMLInputElement>('input[placeholder*="تسوية"]') ?? container.querySelector<HTMLInputElement>("input:not([inputmode])");
    expect(reasonBox?.value).toContain("عكس القيد JE-2026-TEST");
    // Two lines, each with a debit box then a credit box: the original debited
    // 300 from a1 and credited a2, so the reversal credits a1 and debits a2.
    const amounts = [...container.querySelectorAll<HTMLInputElement>('input[inputmode="decimal"]')].map((i) => i.value);
    expect(amounts).toEqual(["", "300", "300", ""]);
    // Both pickers must come back filled: an empty account made the reversal
    // look filled but refused to save.
    const chosen = [...container.querySelectorAll<HTMLSelectElement>("select")].map((s) => s.value).filter((v) => v.startsWith("a"));
    expect(chosen).toEqual(["a1", "a2"]);
  });
});
