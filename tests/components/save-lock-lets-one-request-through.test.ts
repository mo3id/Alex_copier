// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { useSaveOnce } from "@/lib/use-save-once";

/**
 * تلات دوسات في نفس اللحظة = طلب واحد.
 *
 * Three quick clicks on «تسجيل دفعة» posted three payments of 100 with one
 * toast, because `saving` in state is still false for every click in the same
 * frame — React has not re-rendered yet. The lock lives in a ref, so the second
 * click already sees it.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Harness({ onSave }: { onSave: () => void }) {
  const lock = useSaveOnce();
  const [, setBusy] = useState(false);
  return createElement(
    "button",
    {
      onClick: () => {
        if (!lock.begin()) return;
        setBusy(true);
        onSave();
        // The real handlers release in `finally`; this stands in for it.
        setTimeout(() => {
          lock.end();
          setBusy(false);
        }, 50);
      },
    },
    "حفظ",
  );
}

describe("the save lock", () => {
  it("lets one request through when the button is clicked three times at once", async () => {
    let calls = 0;
    act(() => root.render(createElement(Harness, { onSave: () => { calls += 1; } })));
    const button = container.querySelector("button")!;
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(calls).toBe(1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    // Once it is done, the next click is a new save.
    act(() => button.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(calls).toBe(2);
  });

  it("the money forms take the lock before they send", () => {
    const customers = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/customers/page.tsx"), "utf8");
    const supplier = fs.readFileSync(path.join(process.cwd(), "src/components/RecordSupplierPaymentModal.tsx"), "utf8");
    for (const [name, text, lock] of [
      ["customers", customers, "paymentSave"],
      ["supplier", supplier, "saveLock"],
    ] as const) {
      expect(text, name).toContain("useSaveOnce()");
      const begin = text.indexOf(`if (!${lock}.begin()) return;`);
      const save = text.indexOf(name === "customers" ? "setSavingPayment(true);" : "setSaving(true);");
      expect(begin, name).toBeGreaterThan(-1);
      expect(save, name).toBeGreaterThan(-1);
      // Taken at the moment the save starts, after the cheap validations.
      expect(Math.abs(begin - save), name).toBeLessThan(400);
    }
  });

  it("the customer's debt is decremented, not written from a stale read", () => {
    const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/[id]/payments/route.ts"), "utf8");
    expect(route).toContain("remainingDebt: { decrement: paymentAmount }");
    expect(route).not.toContain("remainingDebt: newRemaining");
  });
});
