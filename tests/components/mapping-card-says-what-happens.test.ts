// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/context";
import UIProvider from "@/components/UIProvider";
import AccountingMappingCard from "@/components/AccountingMappingCard";

/**
 * D1: the mapping screen showed «— غير مربوط —» and a reader took it to mean
 * the voucher would be refused. It is not refused: the posting path falls back
 * to the company's own 1001. The screen has to say what actually happens.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

const mapping = {
  accounts: [{ id: "acc-1", code: "1001", name: "الصندوق", accountType: "ASSET" }],
  treasuries: [
    { id: "t1", name: "خزينة شركة الجملة آلات", type: "CASH", isActive: true, accountId: null },
    { id: "t2", name: "خزينة شركة القطاعي", type: "CASH", isActive: true, accountId: "acc-3" },
  ],
  categories: [],
};

async function render() {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => mapping })));
  const element: ReactElement = createElement(
    I18nProvider,
    null,
    createElement(UIProvider, null, createElement(AccountingMappingCard, { companies: [{ id: "company1", name: "ألات", nameAr: "شركة جملة آلات" }] })),
  );
  await act(async () => {
    root.render(element);
  });
  await act(async () => {
    await Promise.resolve();
  });
  return (container.textContent ?? "").replace(/\s+/g, " ");
}

describe("the cash-box mapping screen", () => {
  it("says the voucher still posts to 1001 instead of promising a refusal", async () => {
    const shown = await render();
    expect(shown).toContain("خزينة شركة الجملة آلات");
    expect(shown).toContain("1001");
    expect(shown).toContain("مش مربوطة بحساب");
    // The promise that was never kept.
    expect(shown).not.toContain("هيترفض");
  });

  it("says linking moves no money", async () => {
    const shown = await render();
    expect(shown).toContain("مش بيرحّل قيد ولا بيغيّر أي رصيد");
  });
});
