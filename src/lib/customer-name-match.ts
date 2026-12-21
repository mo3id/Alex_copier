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

/**
 * Group id per row for rows whose names are similar, and no id for a row that
 * stands alone.
 *
 * Two rows are similar when their normalized names are equal, or when the
 * shorter one (two words or more) appears as whole words inside the longer one —
 * «مكتبة المصطفى» inside «مكتبة المصطفى الشرقاوى سابقًا». A single word never
 * matches, or «مكتبة» would colour two hundred rows. A group larger than
 * MAX_GROUP is left uncoloured: a colour that covers half the page says nothing.
 */
const MAX_GROUP = 15;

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
  let color = 0;
  const keys = [...byName.keys()];

  for (const key of keys) {
    if (key.split(" ").length < 2) continue;
    const members = new Set<string>();
    for (const other of keys) {
      if (other === key || ` ${other} `.includes(` ${key} `)) {
        for (const id of byName.get(other) ?? []) members.add(id);
      }
    }
    if (members.size < 2 || members.size > MAX_GROUP) continue;
    // A row already coloured by a tighter group keeps that group.
    if ([...members].every((id) => groups.has(id))) continue;
    for (const id of members) if (!groups.has(id)) groups.set(id, color % 8);
    color += 1;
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
