/**
 * One place for how a number looks in this app.
 *
 * The screens had a mix of English digits (browser default) and Arabic-Indic
 * digits (ar-EG), so the same amount read differently on two pages. Everything
 * goes through here so a change of style is one edit, not a hunt.
 *
 * The house style is Arabic words with Latin digits (123, not ١٢٣): the words
 * stay Arabic, every digit and separator is the one the reader's keyboard and
 * bank statements use. `en-US` gives that grouping (1,234.56) with no Arabic-
 * Indic substitution; the currency suffix stays Arabic.
 */

const AR_LOCALE = "en-US";

export function formatNumberAr(
  value: number | string | null | undefined,
  options?: Intl.NumberFormatOptions,
): string {
  const n = typeof value === "string" ? Number(value) : value;
  const safe = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return new Intl.NumberFormat(AR_LOCALE, {
    maximumFractionDigits: 2,
    ...options,
  }).format(safe);
}

/** An amount with the currency suffix the tables already show. */
export function formatMoneyAr(value: number | string | null | undefined): string {
  return `${formatNumberAr(value)} ج.م`;
}

/**
 * An amount with its sign.
 *
 * A zero is not a change: «+0» and «−0» are noise on a card, and a minus on a
 * zero reads as a loss that did not happen. The sign is printed for a real
 * amount only, and the currency keeps its space.
 */
/**
 * The sign to print before a value that is added or subtracted, and nothing at
 * all for zero.
 *
 * Nine cards on the companies page read «إجمالي الإيرادات +0» and «تكلفة
 * البضاعة المباعة −0» because the sign was typed into the markup next to the
 * number. A zero has no direction, so it takes no sign; every screen that adds
 * or subtracts asks this instead of writing the sign itself.
 */
export function signPrefixAr(
  value: number | string | null | undefined,
  sign: "+" | "−" = "+",
): string {
  const n = typeof value === "string" ? Number(value) : value;
  const safe = typeof n === "number" && Number.isFinite(n) ? n : 0;
  return Math.abs(safe) < 0.005 ? "" : sign;
}

export function formatSignedMoneyAr(value: number | string | null | undefined): string {
  const n = typeof value === "string" ? Number(value) : value;
  const safe = typeof n === "number" && Number.isFinite(n) ? n : 0;
  if (Math.abs(safe) < 0.005) return formatMoneyAr(0);
  return `${safe > 0 ? "+" : "−"}${formatMoneyAr(Math.abs(safe))}`;
}

/** Whole counts (quantities, days, invoices) never need decimals. */
export function formatCountAr(value: number | string | null | undefined): string {
  return formatNumberAr(value, { maximumFractionDigits: 0 });
}

/**
 * Numbers follow the interface language: Arabic-Indic digits in the Arabic UI,
 * western digits in the English one. One function so a screen cannot pick its
 * own style — that mix is what made the same total read 25,030 on a card and
 * ٣٠ in the table under it.
 */
export function formatNumberByLocale(
  value: number | string | null | undefined,
  locale: string | undefined,
  options?: Intl.NumberFormatOptions,
): string {
  const n = typeof value === "string" ? Number(value) : value;
  const safe = typeof n === "number" && Number.isFinite(n) ? n : 0;
  const tag = locale === "en" ? "en-US" : AR_LOCALE;
  return new Intl.NumberFormat(tag, { maximumFractionDigits: 2, ...options }).format(safe);
}
