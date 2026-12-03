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

function validateControl(control: ValidatableControl): boolean {
  const checked = control instanceof HTMLInputElement
    ? control.type === "radio" && control.form
      ? Array.from(control.form.querySelectorAll<HTMLInputElement>('input[type="radio"]')).some((radio) => radio.name === control.name && radio.checked)
      : control.checked
    : undefined;
  const error = arabicFieldError({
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

export default function ArabicFormValidation() {
  useEffect(() => {
    const onSubmit = (event: Event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      const invalid: ValidatableControl[] = [];
      for (const field of Array.from(form.querySelectorAll<ValidatableControl>(CONTROL_SELECTOR))) {
        if (!validateControl(field)) invalid.push(field);
      }
      if (invalid.length) {
        event.preventDefault();
        event.stopPropagation();
        invalid[0].focus();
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
  }, []);

  return null;
}
