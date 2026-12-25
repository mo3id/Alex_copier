/**
 * مطابقة عربية للبحث: الكلمة اللي بيدوّر بيها المستخدم لازم تلاقي الشكل اللي
 * مكتوب في الشرح، حتى لو الاختلاف حرف واحد.
 *
 * A literal substring search made a written explanation unreachable: the
 * product-archive refusal says «صفّر الكمية بتسوية مخزون», the guide is titled
 * «تسوية المخزون», and the one letter that differs between them — the definite
 * article — was enough for the search to answer «لا توجد نتيجة مطابقة» for an
 * explanation that was on the page all along. The same reader types «استلام»
 * for «إستلام» and «مخزن» for «مخزن» with a hamza; none of that is a different
 * word.
 */

const DIACRITICS = /[\u064B-\u0652\u0670\u0640\u06D6-\u06ED]/g;
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** The text as it is written, with the differences that are not words removed. */
export function normalizeArabic(input: string): string {
  return input
    .replace(DIACRITICS, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The same text with the definite article taken off each word, so «تسوية مخزون»
 * and «تسوية المخزون» are the same query. Short words keep their letters: «ال»
 * on a three-letter word is more likely part of it than an article.
 */
export function searchKey(input: string): string {
  return normalizeArabic(input)
    .split(" ")
    .map((word) => (word.length > 3 && word.startsWith("ال") ? word.slice(2) : word))
    .join(" ");
}

/** Whether a query finds this text: the whole phrase first, then every word of it. */
export function matchesArabicSearch(haystack: string, query: string): boolean {
  const needle = searchKey(query);
  if (!needle) return true;
  const hay = searchKey(haystack);
  if (hay.includes(needle)) return true;
  return needle.split(" ").filter(Boolean).every((word) => hay.includes(word));
}
