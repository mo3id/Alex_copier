import { checkEgyptPhone } from "@/lib/phone";
import { isValidEmail } from "@/lib/validators";

/** One refusal per field, keyed by the field name the form uses. */
export type FieldErrors = Record<string, string>;

/**
 * The phone and email rule of every form, answered before the request.
 *
 * The server already refuses both (see src/lib/phone.ts), but a refusal that
 * only arrives as a toast leaves the dialog looking saved. These checks run on
 * the same rule so the message lands under the field the person must fix.
 */
export function contactFieldErrors(values: { phone?: string | null; email?: string | null }): FieldErrors {
  const errors: FieldErrors = {};
  const phone = (values.phone ?? "").trim();
  if (phone) {
    const check = checkEgyptPhone(phone);
    if (!check.ok) errors.phone = check.error;
  }
  const email = (values.email ?? "").trim();
  if (email && !isValidEmail(email)) {
    errors.email = "البريد الإلكتروني غير صالح. اكتبه بالشكل name@example.com.";
  }
  return errors;
}

/** The per-field refusals a route sent back, when it named the fields. */
export function fieldErrorsFrom(body: unknown): FieldErrors {
  const source = (body as { fieldErrors?: unknown } | null | undefined)?.fieldErrors;
  if (!source || typeof source !== "object") return {};
  const errors: FieldErrors = {};
  for (const [field, message] of Object.entries(source as Record<string, unknown>)) {
    if (typeof message === "string" && message.trim()) errors[field] = message;
  }
  return errors;
}

/** Drop one field's error as soon as the person edits that field. */
export function clearFieldError(errors: FieldErrors, field: string): FieldErrors {
  if (!(field in errors)) return errors;
  const next = { ...errors };
  delete next[field];
  return next;
}
