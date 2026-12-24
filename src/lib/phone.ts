/**
 * One phone rule for every form that takes a phone number.
 *
 * The field accepted anything: a customer was saved with «abc» and another with
 * «12», and both went into the database, because the only check was "8 to 15
 * digits" and most screens never called it. Egypt's mobile numbers are 11
 * digits starting 010, 011, 012 or 015, and the same number arrives as
 * +2010…, 002010… or 010… from three different places.
 */

/** Egyptian mobile prefixes, after the leading zero. */
const EG_MOBILE_PREFIXES = ["10", "11", "12", "15"];

/** What the reader is told when the number does not fit. */
export const PHONE_ERROR_AR =
  "رقم الهاتف غير صالح. اكتب رقم موبايل مصري من 11 رقم يبدأ بـ010 أو 011 أو 012 أو 015، أو اكتبه بـ+20 قبل الرقم.";

export type PhoneCheck = { ok: true; value: string } | { ok: false; error: string };

/** Strip spaces, dashes, dots and brackets; keep a leading plus. */
export function normalizePhone(value: string): string {
  const trimmed = String(value ?? "").trim();
  const cleaned = trimmed.replace(/[\s\-().]/g, "");
  const plus = cleaned.startsWith("+");
  const digits = cleaned.replace(/\D/g, "");
  return plus ? `+${digits}` : digits;
}

/**
 * An Egyptian mobile number, stored the local way (01012345678).
 *
 * Empty is not an error: the field is optional on every screen that uses it,
 * and the caller decides whether it is required. Anything that is not a number
 * at all is refused, so a letter cannot reach the database.
 */
export function checkEgyptPhone(value: unknown): PhoneCheck {
  if (value === null || value === undefined || String(value).trim() === "") return { ok: true, value: "" };
  // A value with letters in it is not a phone number with formatting: it is a
  // typo or a wrong field, and stripping the letters would save a different
  // number than the one the reader typed.
  if (/[A-Za-z\u0621-\u064A]/.test(String(value))) return { ok: false, error: PHONE_ERROR_AR };
  const normalized = normalizePhone(String(value));
  let digits = normalized.replace(/\D/g, "");
  if (normalized.startsWith("+")) {
    if (!digits.startsWith("20")) return { ok: false, error: PHONE_ERROR_AR };
    digits = digits.slice(2);
  } else if (digits.startsWith("0020")) {
    digits = digits.slice(4);
  } else if (digits.startsWith("20") && digits.length === 12) {
    digits = digits.slice(2);
  }
  // After the country code the number is 10 digits starting with 1x.
  const local = digits.length === 10 && digits.startsWith("1") ? `0${digits}` : digits;
  if (local.length !== 11 || !local.startsWith("0")) return { ok: false, error: PHONE_ERROR_AR };
  if (!EG_MOBILE_PREFIXES.includes(local.slice(1, 3))) return { ok: false, error: PHONE_ERROR_AR };
  return { ok: true, value: local };
}

/** Kept for the callers that only need a yes/no answer. */
export function isValidPhone(value: string): boolean {
  const check = checkEgyptPhone(value);
  return check.ok && check.value !== "";
}
