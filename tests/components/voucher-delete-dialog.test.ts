// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/context";
import VoucherDeleteDialog from "@/components/treasury/VoucherDeleteDialog";

/**
 * The screen has to say what the server said. A refused voucher delete used to
 * read as a click that did nothing: the dialog stayed, no sentence appeared, and
 * the only record of the refusal was in the server's own log. These tests drive
 * the real dialog in a DOM and read what a person would read.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const voucher = { id: "tx1", voucherNumber: "RCV-2026-0021", voucherType: "RECEIPT" };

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

function renderDialog(props: Partial<Parameters<typeof VoucherDeleteDialog>[0]> = {}) {
  const element: ReactElement = createElement(
    I18nProvider,
    null,
    createElement(VoucherDeleteDialog, {
      voucher,
      onClose: () => {},
      onDeleted: () => {},
      ...props,
    }),
  );
  return act(async () => {
    root.render(element);
  });
}

async function typeReason(text: string) {
  const area = container.querySelector("textarea") as HTMLTextAreaElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function confirmButton() {
  return Array.from(container.querySelectorAll("button")).find((button) =>
    (button.textContent ?? "").includes("تأكيد الحذف"),
  ) as HTMLButtonElement | undefined;
}

/** The server's answer, as the browser would hand it to the page. */
function response(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

describe("VoucherDeleteDialog", () => {
  it("shows the server's refusal sentence and its code instead of nothing", async () => {
    const refusal = {
      error: "لا يمكن حذف حركة داخل فترة رواتب مقفلة. البديل الصحيح: استخدم سنداً تصحيحياً في الفترة المفتوحة.",
      code: "PERIOD_LOCKED",
    };
    vi.stubGlobal("fetch", vi.fn(async () => response(409, refusal)));
    const refused: string[] = [];
    await renderDialog({ onRefused: (message: string) => refused.push(message) });

    // Nothing typed yet: the confirm button says so rather than answering.
    expect(confirmButton()?.disabled).toBe(true);

    await typeReason("اتعمل بالغلط");
    expect(confirmButton()?.disabled).toBe(false);

    await act(async () => {
      confirmButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const shown = container.textContent ?? "";
    expect(shown).toContain("فترة رواتب مقفلة");
    expect(shown).toContain("PERIOD_LOCKED");
    // The page gets the same sentence, so its banner can outlive the dialog.
    expect(refused[0]).toContain("فترة رواتب مقفلة");
    // The dialog stays open on a refusal: the user has to see the answer.
    expect(container.querySelector("textarea")).not.toBeNull();
  });

  it("says the connection dropped when the request never lands", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await renderDialog();
    await typeReason("اتعمل بالغلط");
    await act(async () => {
      confirmButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent ?? "").toContain("انقطع الاتصال");
  });

  it("shows a sentence even when the server sends no readable body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(500, null)));
    await renderDialog();
    await typeReason("اتعمل بالغلط");
    await act(async () => {
      confirmButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.textContent ?? "").toContain("حدث خطأ غير متوقع");
  });

  it("hands the voucher to the page when the delete goes through", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(200, { ok: true })));
    const deleted: string[] = [];
    await renderDialog({ onDeleted: (target: { id: string }) => deleted.push(target.id) });
    await typeReason("اتعمل بالغلط");
    await act(async () => {
      confirmButton()?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(deleted).toEqual(["tx1"]);
  });
});
