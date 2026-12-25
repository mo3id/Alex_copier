// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/context";
import JournalEntryDeleteDialog from "@/components/accounting/JournalEntryDeleteDialog";

/**
 * The confirmation has to say what actually happens to the money and to the
 * balances, and the reason has to be asked for in words a person can read —
 * not by a button that silently does nothing.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = {
  entryNumber: "JE-000042",
  description: "قيد افتتاحي — صنف مؤرشف",
  date: "2026-12-20T00:00:00.000Z",
  totalDebit: 1200,
  items: [
    { debit: 1200, credit: 0, account: { code: "1101", name: "آلات" } },
    { debit: 0, credit: 1200, account: { code: "3101", name: "رأس المال" } },
  ],
};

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
});

function render(props: Partial<Parameters<typeof JournalEntryDeleteDialog>[0]> = {}) {
  const element: ReactElement = createElement(
    I18nProvider,
    null,
    createElement(JournalEntryDeleteDialog, {
      entry,
      onConfirm: () => {},
      onClose: () => {},
      ...props,
    }),
  );
  act(() => {
    root.render(element);
  });
  return container;
}

const text = () => (container.textContent ?? "").replace(/\s+/g, " ");

const button = (label: string) =>
  Array.from(container.querySelectorAll("button")).find((node) => (node.textContent ?? "").includes(label)) as HTMLButtonElement | undefined;

const typeReason = (value: string) => {
  const field = container.querySelector("textarea") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(field, value);
  act(() => {
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("the journal entry delete dialog", () => {
  it("names the entry, the amount and the accounts before anything is typed", () => {
    render();
    const shown = text();
    expect(shown).toContain("JE-000042");
    expect(shown).toContain("قيد افتتاحي — صنف مؤرشف");
    expect(shown).toContain("1,200");
    expect(shown).toContain("آلات");
    expect(shown).toContain("رأس المال");
    expect(shown).toContain("عدد الأسطر");
  });

  it("says what happens to the balances, not just «سيتم الحذف»", () => {
    render();
    const shown = text();
    expect(shown).toContain("ميزان المراجعة");
    expect(shown).toContain("رصيد الحسابات");
    // The document itself survives; only the entry goes.
    expect(shown).toContain("ما بيحذفش المستند نفسه");
    expect(shown).not.toMatch(/^سيتم الحذف\s*\.?$/);
  });

  it("refuses a missing reason with a sentence, and does not call the server", () => {
    const onConfirm = vi.fn();
    render({ onConfirm });
    act(() => {
      button("حذف القيد نهائيًا")?.click();
    });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(text()).toContain("سبب الحذف إلزامي");
    const field = container.querySelector("textarea") as HTMLTextAreaElement;
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("sends the reason once it is written", () => {
    const onConfirm = vi.fn();
    render({ onConfirm });
    typeReason("قيد افتتاحي لصنف مؤرشف — مالوش مستند");
    act(() => {
      button("حذف القيد نهائيًا")?.click();
    });
    expect(onConfirm).toHaveBeenCalledWith("قيد افتتاحي لصنف مؤرشف — مالوش مستند");
  });

  it("shows the server's refusal in the dialog", () => {
    render({ error: "حذف القيود متاح للمدير العام ومدير الشركة والمحاسب فقط." });
    expect(text()).toContain("للمدير العام ومدير الشركة والمحاسب فقط");
  });
});
