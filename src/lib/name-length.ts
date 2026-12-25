/**
 * حد أقصى لطول أي اسم بيتكتب في النظام.
 *
 * A 197-character customer name saved without a word: it overflowed its cell,
 * pushed the table into a horizontal scroll and grew the row from 68px to 86px,
 * and it would have been cut on every printed invoice. A name is a label, not a
 * document: 120 characters holds «شركة ... للاستيراد والتصدير» with room to
 * spare, and anything longer is a description that belongs in the notes field.
 *
 * The rule lives on the server. The form can say it first, but a request that
 * skips the form still meets it.
 */
export const MAX_NAME_LENGTH = 120;

export type NameLengthProblem = { error: string; code: "NAME_TOO_LONG"; fieldErrors: Record<string, string> };

/**
 * The refusal for a name over the limit, or null when the name fits.
 * `label` is the field as the screen names it («اسم العميل»), so the sentence
 * says which field to shorten.
 */
export function nameTooLong(name: unknown, label: string, field = "name"): NameLengthProblem | null {
  if (typeof name !== "string") return null;
  // Counted as characters, not bytes: an Arabic letter is one character to the
  // person typing it, however many bytes it takes.
  const length = Array.from(name.trim()).length;
  if (length <= MAX_NAME_LENGTH) return null;
  const message = `${label} أطول من المسموح — الحد ${MAX_NAME_LENGTH} حرف، والاسم الحالي ${length} حرف. اختصر الاسم وحاول تاني.`;
  return { error: message, code: "NAME_TOO_LONG", fieldErrors: { [field]: message } };
}

/** The same check for the Arabic name field, which some records carry beside the other one. */
export function nameArTooLong(nameAr: unknown, label = "الاسم بالعربي"): NameLengthProblem | null {
  return nameTooLong(nameAr, label, "nameAr");
}
