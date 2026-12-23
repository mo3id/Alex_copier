/**
 * ت14: one shape for a success message, everywhere.
 *
 * The screens drifted: some said «تم الحفظ بنجاح» with no idea what was saved,
 * some said «تم الحفظ» , some named the document. The office reads these as
 * confirmation that the thing it just did actually happened, so every one of
 * them now says the same two things: what happened, and to which document.
 */
export type SuccessAction = "saved" | "updated" | "deleted";

const AR_VERB: Record<SuccessAction, string> = {
  saved: "تم حفظ",
  updated: "تم تعديل",
  deleted: "تم حذف",
};

const EN_VERB: Record<SuccessAction, string> = {
  saved: "Saved",
  updated: "Updated",
  deleted: "Deleted",
};

export interface SuccessMessageInput {
  action: SuccessAction;
  /** What was saved, in the office's words: «فاتورة بيع», «إذن استلام», «عميل». */
  entity: string;
  /** The document number, when the record has one. */
  reference?: string | null;
  locale?: string;
}

export function successMessage({ action, entity, reference, locale }: SuccessMessageInput): string {
  const ref = (reference ?? "").trim();
  if (locale === "en") {
    const verb = EN_VERB[action];
    const noun = entity.trim();
    return ref ? `${verb} ${noun} ${ref}` : `${verb} ${noun}`;
  }
  const verb = AR_VERB[action];
  const noun = entity.trim();
  return ref ? `${verb} ${noun} ${ref}` : `${verb} ${noun}`;
}
