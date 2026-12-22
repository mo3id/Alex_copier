/**
 * One phone number, one key.
 *
 * The number is the way the office knows a customer (it is what they call and
 * what they send a WhatsApp to), so the same number sitting on two records
 * splits one person's debts across two accounts. The screens warn before such a
 * record is saved; this file holds the comparison and the warning text.
 *
 * The stored values are typed by hand and disagree: «01000000077»,
 * «+20 100 000 0077», «00201000000077» and «0100-000-0077» are one number.
 * Every form is reduced to the same key before two records are compared.
 */

/** The comparable form of a phone number: digits only, no country or trunk prefix. */
export function phoneKey(value: string | null | undefined): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("00")) digits = digits.slice(2);
  // +20 100 000 0077 -> 100 000 0077
  if (digits.startsWith("20") && digits.length >= 10) digits = digits.slice(2);
  // 0100 000 0077 -> 100 000 0077
  if (digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

/**
 * A key shorter than this is not evidence: a few digits match half the file,
 * and warning about them would train the office to click through the warning.
 */
export const MIN_PHONE_KEY_LENGTH = 7;

export type PhoneOwnerKind = "customer" | "supplier";

export interface PhoneOwner {
  kind: PhoneOwnerKind;
  id: string;
  name: string;
}

/** «العميل «أحمد»» — the sentence the warning builds from. */
export function phoneOwnerLabel(owner: PhoneOwner): string {
  return `${owner.kind === "customer" ? "العميل" : "المورد"} «${owner.name}»`;
}

/**
 * The warning itself. It names the owner, says plainly that saving is still
 * allowed, and says why it matters — a warning an accountant can act on, not a
 * wall. Nothing here blocks the save: the screen asks, the person decides.
 */
export function phoneDuplicateWarning(
  phone: string,
  owners: PhoneOwner[],
): { title: string; message: string; confirmLabel: string; cancelLabel: string } {
  const names = owners.map(phoneOwnerLabel).join(" · ");
  return {
    title: "رقم التليفون مسجل بالفعل",
    message:
      `الرقم ${phone.trim()} مسجل عند ${names}.\n\n`
      + "مش بنمنع الحفظ: لو ده نفس الشخص أو رقم مشترك بين فروع لنفس المكتب، كمّل عادي.\n"
      + "لو ده حساب جديد لنفس الشخص، الأفضل تفتح الحساب الموجود بدل ما تعمل حساب تاني — عشان الديون ما تتفرقش على حسابين.\n\n"
      + "تحب تكمل بالحفظ؟",
    confirmLabel: "متابعة والحفظ",
    cancelLabel: "رجوع للمراجعة",
  };
}
