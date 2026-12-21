/**
 * The one normalization the customer screens and the merge use.
 *
 * Two cards are the same customer when their names match after this: the
 * definite article «ال» dropped from every word, the hamza forms folded to ا,
 * ى → ي, ة → ه, diacritics and tatweel removed, spaces collapsed, and the words
 * sorted — so «الشركة الهاشمية», «الشركه الهاشميه» and «شركة هاشمية» all meet.
 *
 * A shared phone is NOT evidence of a duplicate: branches of one organisation
 * share a switchboard number, so the match is the name, and the phone only
 * decides whether a group may be merged automatically.
 */
const DIACRITICS = /[\u064B-\u0652\u0640]/g;

export function normalizeCustomerName(name: string | null | undefined): string {
  return String(name ?? "")
    .toLowerCase()
    .replace(DIACRITICS, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((word) => word.replace(/^ال/, ""))
    .sort()
    .join(" ");
}

/** Group id per row for rows whose normalized name appears more than once. */
export function similarNameGroups(rows: Array<{ id: string; name: string }>): Map<string, number> {
  const byName = new Map<string, string[]>();
  for (const row of rows) {
    const key = normalizeCustomerName(row.name);
    if (!key) continue;
    const list = byName.get(key);
    if (list) list.push(row.id);
    else byName.set(key, [row.id]);
  }
  const groups = new Map<string, number>();
  let index = 0;
  for (const ids of byName.values()) {
    if (ids.length < 2) continue;
    const color = index % 8;
    index += 1;
    for (const id of ids) groups.set(id, color);
  }
  return groups;
}

/**
 * Light background plus a colored side bar — readable at a glance, and the
 * screen only: the print sheet stays black on white.
 */
export const SIMILAR_NAME_STYLES = [
  "bg-sky-50 border-s-sky-500 print:bg-transparent print:border-s-transparent",
  "bg-amber-50 border-s-amber-500 print:bg-transparent print:border-s-transparent",
  "bg-emerald-50 border-s-emerald-500 print:bg-transparent print:border-s-transparent",
  "bg-violet-50 border-s-violet-500 print:bg-transparent print:border-s-transparent",
  "bg-rose-50 border-s-rose-500 print:bg-transparent print:border-s-transparent",
  "bg-teal-50 border-s-teal-500 print:bg-transparent print:border-s-transparent",
  "bg-orange-50 border-s-orange-500 print:bg-transparent print:border-s-transparent",
  "bg-indigo-50 border-s-indigo-500 print:bg-transparent print:border-s-transparent",
];
