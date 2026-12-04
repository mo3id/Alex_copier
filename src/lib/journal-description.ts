/**
 * Arabic, uniform wording for descriptions the system wrote in English or
 * with raw ids (T32, T34). Applied when a description is shown, so old rows
 * read the same as new ones. The stored text is never changed.
 */
const RULES: [RegExp, (...m: string[]) => string][] = [
  [/^Contract collection\s+(\S+)\s*$/i, (_m, no) => `تحصيل عقد رقم ${no}`],
  [/^Additional investor capital contribution \((.+)\)$/i, (_m, n) => `مساهمة إضافية في رأس المال (${n})`],
  [/^Investor capital contribution \((.+)\)$/i, (_m, n) => `مساهمة رأس مال (${n})`],
  [/^Sales return refund \((.+)\)$/i, (_m, id) => `رد مبلغ مرتجع مبيعات (${shortId(id)})`],
  [/^Purchase return refund \((.+)\)$/i, (_m, id) => `رد مبلغ مرتجع مشتريات (${shortId(id)})`],
  [/^(.*?)\s*-\s*expense\s+(\d+(?:\.\d+)?)\s+general\s*$/i, (_m, who, amt) => `${who ? who.trim() + " - " : ""}مصروف عام ${amt}`],
];

/** A raw cuid is long and unreadable; show the readable part only. */
function shortId(id: string): string {
  const value = id.trim();
  const prefixed = /^([A-Z]{2,5}-)(.+)$/.exec(value);
  const body = prefixed ? prefixed[2] : value;
  const tail = body.length > 8 ? body.slice(-6).toUpperCase() : body;
  return `${prefixed ? prefixed[1] : ""}${tail}`;
}

export function localizeJournalDescription(text: string | null | undefined): string {
  const raw = (text ?? "").trim();
  if (!raw) return "";
  let out = raw;
  for (const [pattern, build] of RULES) {
    const m = pattern.exec(raw);
    if (m) {
      out = build(...(m as unknown as string[]));
      break;
    }
  }
  // One form for account references: "من ح/ X الي ح/ Y" -> "من ح/X إلى ح/Y".
  return out
    .replace(/من\s*ح\s*\/\s*/g, "من ح/")
    .replace(/(?:الي|الى|إلى)\s*ح\s*\/\s*/g, "إلى ح/");
}
