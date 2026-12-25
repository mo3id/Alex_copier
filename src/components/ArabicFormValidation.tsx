"use client";

import { useEffect } from "react";
import { arabicFieldError } from "@/lib/arabic-form-validation";

type ValidatableControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
const CONTROL_SELECTOR = "input, select, textarea";
let errorId = 0;

function clearError(control: ValidatableControl) {
  const id = control.dataset.arabicValidationId;
  if (!id) return;
  document.getElementById(id)?.remove();
  control.removeAttribute("aria-invalid");
  const describedBy = (control.getAttribute("aria-describedby") || "")
    .split(/\s+/)
    .filter((value) => value && value !== id);
  if (describedBy.length) control.setAttribute("aria-describedby", describedBy.join(" "));
  else control.removeAttribute("aria-describedby");
  delete control.dataset.arabicValidationId;
}

/**
 * The name the screen gives this field: an explicit aria-label, its own label
 * element, the label wrapped around it, or its placeholder — in that order.
 */
function fieldLabel(control: ValidatableControl): string | null {
  const explicit = control.getAttribute("aria-label") || "";
  if (explicit.trim()) return explicit.trim();
  if (control.id) {
    const forLabel = document.querySelector(`label[for="${control.id.replace(/"/g, '\\"')}"]`);
    const text = forLabel?.textContent?.trim();
    if (text) return text;
  }
  const previous = control.previousElementSibling;
  if (previous && previous.tagName === "LABEL" && previous.textContent?.trim()) {
    return previous.textContent.trim();
  }
  const wrapping = control.closest("label");
  if (wrapping && wrapping.textContent?.trim()) return wrapping.textContent.trim();
  const sibling = control.parentElement?.querySelector("label");
  if (sibling && sibling.textContent?.trim()) return sibling.textContent.trim();
  const placeholder = control.getAttribute("placeholder");
  return placeholder && placeholder.trim() ? placeholder.trim() : null;
}

/**
 * A control nobody can see or reach.
 *
 * Pickers keep hidden mirror inputs for their value (`aria-hidden`, zero size,
 * fully transparent). They were validated like real fields, so a refusal marked
 * three invisible boxes and the reader was told «هذا الحقل مطلوب» about a field
 * that is not on the screen. Hidden controls take no part in the refusal.
 */
function isHiddenControl(control: ValidatableControl): boolean {
  if (control.getAttribute("aria-hidden") === "true") return true;
  if (control.getClientRects().length === 0) return true;
  const style = typeof window !== "undefined" ? window.getComputedStyle(control) : null;
  if (style && (style.opacity === "0" || style.visibility === "hidden" || style.display === "none")) return true;
  return false;
}

function validateControl(control: ValidatableControl): boolean {
  // A hidden mirror is not a field: it neither blocks the save nor carries a
  // message, and the visible picker is the field that answers for it.
  if (isHiddenControl(control)) return true;
  const checked = control instanceof HTMLInputElement
    ? control.type === "radio" && control.form
      ? Array.from(control.form.querySelectorAll<HTMLInputElement>('input[type="radio"]')).some((radio) => radio.name === control.name && radio.checked)
      : control.checked
    : undefined;
  const error = arabicFieldError({
    label: fieldLabel(control),
    required: control.required,
    type: control.type,
    value: control.value,
    checked,
    min: control.getAttribute("min"),
    max: control.getAttribute("max"),
    minLength: control.getAttribute("minlength"),
    validity: control.validity,
  });
  if (!error) {
    clearError(control);
    return true;
  }

  control.setAttribute("aria-invalid", "true");
  let id = control.dataset.arabicValidationId;
  let message = id ? document.getElementById(id) : null;
  if (!message) {
    id = `arabic-field-error-${++errorId}`;
    const paragraph = document.createElement("p");
    paragraph.id = id;
    paragraph.setAttribute("role", "alert");
    paragraph.className = "mt-1 text-xs font-medium text-red-600";
    control.insertAdjacentElement("afterend", paragraph);
    message = paragraph;
    control.dataset.arabicValidationId = id;
    const describedBy = control.getAttribute("aria-describedby");
    control.setAttribute("aria-describedby", [describedBy, id].filter(Boolean).join(" "));
  }
  message.textContent = error;
  return false;
}

/**
 * Walks a submitted form, writes the Arabic message under every refused field
 * and returns the ones that were refused.
 */
export function validateSubmittedForm(form: HTMLFormElement): ValidatableControl[] {
  const invalid: ValidatableControl[] = [];
  for (const field of Array.from(form.querySelectorAll<ValidatableControl>(CONTROL_SELECTOR))) {
    // A field nobody can see cannot be filled in, and blocking the save on it
    // leaves the reader pressing a button that does nothing: the message lands
    // next to a control that is hidden behind a step or a closed section.
    if (isHiddenControl(field)) continue;
    if (!validateControl(field)) invalid.push(field);
  }
  return invalid;
}

/**
 * Installs the app-wide validator on the document and returns the uninstaller.
 * Exported so the behaviour itself can be tested without a browser.
 */
export function installFormValidation(): () => void {
  const onSubmit = (event: Event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    const invalid = validateSubmittedForm(form);
    if (invalid.length) {
      // Stop the browser's own submit, and stop nothing else: the event keeps
      // travelling to React, whose onSubmit then sees `defaultPrevented` and
      // decides. Calling stopPropagation here killed onSubmit for every form in
      // the app that carries `noValidate`, so a refused field left the button
      // dead with no request and no message.
      event.preventDefault();
      // The message sits under the field: scroll it into view, or the reader
      // sees a form that simply refused to save.
      invalid[0].scrollIntoView?.({ block: "center", behavior: "smooth" });
      invalid[0].focus?.({ preventScroll: true });
    }
  };
  const onInput = (event: Event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) {
      validateControl(target);
    }
  };

  document.addEventListener("submit", onSubmit, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("change", onInput, true);
  return () => {
    document.removeEventListener("submit", onSubmit, true);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("change", onInput, true);
  };
}

export default function ArabicFormValidation() {
  useEffect(() => installFormValidation(), []);
  return null;
}
