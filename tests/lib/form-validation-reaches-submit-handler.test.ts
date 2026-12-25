// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { installFormValidation } from "@/components/ArabicFormValidation";

/**
 * التحقق ما يقتلش الـsubmit.
 *
 * The validator runs on the document in the capture phase. It used to call
 * stopPropagation as well as preventDefault, which killed React's onSubmit for
 * every form in the app that carries `noValidate` — the click landed, the form
 * submitted, and the save never ran: no request, no message, a dead button.
 *
 * These tests drive a real form through the real listener: a refused field must
 * stop the browser's submit, show its message, and still let the event reach the
 * handler.
 */
function mountForm(html: string): HTMLFormElement {
  document.body.innerHTML = html;
  const form = document.querySelector("form");
  if (!form) throw new Error("no form in the fixture");
  return form as HTMLFormElement;
}

beforeEach(() => {
  document.body.innerHTML = "";
  // jsdom reports no layout, so every element would look hidden and the
  // validator would skip it. Give visible controls a rect.
  Element.prototype.getClientRects = function getClientRects(this: Element) {
    return [{ width: 100, height: 20 }] as unknown as DOMRectList;
  } as typeof Element.prototype.getClientRects;
  Element.prototype.scrollIntoView = () => {};
});

describe("the app-wide form validator", () => {
  it("refuses an empty required field, shows its message, and lets the event reach onSubmit", () => {
    const uninstall = installFormValidation();
    try {
      const form = mountForm(`
        <form novalidate>
          <label for="customer">اسم العميل</label>
          <input id="customer" name="customer" required value="" />
          <button type="submit">حفظ</button>
        </form>`);

      let handlerRan = false;
      let sawDefaultPrevented: boolean | null = null;
      // React listens on the root container in the bubble phase; a bubble
      // listener on the document is the same thing one level up.
      document.addEventListener("submit", (event) => {
        handlerRan = true;
        sawDefaultPrevented = event.defaultPrevented;
      });

      const event = new Event("submit", { bubbles: true, cancelable: true });
      form.dispatchEvent(event);

      // The browser's own submit is stopped...
      expect(event.defaultPrevented).toBe(true);
      // ...the reader is told which field, by name...
      const message = document.querySelector('[role="alert"]');
      expect(message?.textContent ?? "").toContain("اسم العميل");
      // ...and the handler still runs, so the form can decide what to do.
      expect(handlerRan).toBe(true);
      expect(sawDefaultPrevented).toBe(true);
    } finally {
      uninstall();
    }
  });

  it("names the field the reader can see, and ignores the picker's hidden mirrors", () => {
    const uninstall = installFormValidation();
    try {
      const form = mountForm(`
        <form novalidate>
          <label for="voucher-company">الشركة</label>
          <select id="voucher-company" name="companyId" required><option value="">اختر الشركة</option></select>
          <label for="ss-picker">المورد</label>
          <input id="ss-picker" name="supplierId" required value="" />
          <input id="ss-mirror" name="supplierMirror" required aria-hidden="true" value="" />
          <input id="ss-mirror-2" name="supplierMirror2" required value="" />
          <button type="submit">حفظ</button>
        </form>`);
      // The picker's mirrors: transparent, zero size, out of the a11y tree.
      for (const id of ["ss-mirror", "ss-mirror-2"]) {
        const mirror = document.getElementById(id) as HTMLInputElement;
        mirror.getClientRects = () => [] as unknown as DOMRectList;
        mirror.style.opacity = "0";
      }
      let handlerRan = false;
      document.addEventListener("submit", () => { handlerRan = true; });

      const event = new Event("submit", { bubbles: true, cancelable: true });
      form.dispatchEvent(event);

      expect(handlerRan).toBe(true);
      const messages = Array.from(document.querySelectorAll('[role="alert"]')).map((node) => node.textContent ?? "");
      // The first refused field is the visible company picker, named.
      expect(messages.join(" | ")).toContain("الشركة");
      // The mirrors are never marked and never named.
      expect(document.getElementById("ss-mirror")?.getAttribute("aria-invalid")).toBeNull();
      expect(document.getElementById("ss-mirror-2")?.getAttribute("aria-invalid")).toBeNull();
      expect(messages.join(" | ")).not.toContain("supplierMirror");
    } finally {
      uninstall();
    }
  });

  it("lets a valid form through untouched", () => {
    const uninstall = installFormValidation();
    try {
      const form = mountForm(`
        <form novalidate>
          <label for="customer">اسم العميل</label>
          <input id="customer" name="customer" required value="أحمد" />
          <button type="submit">حفظ</button>
        </form>`);

      let handlerRan = false;
      document.addEventListener("submit", () => { handlerRan = true; });

      const event = new Event("submit", { bubbles: true, cancelable: true });
      form.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
      expect(handlerRan).toBe(true);
      expect(document.querySelector('[role="alert"]')).toBeNull();
    } finally {
      uninstall();
    }
  });
});
