/**
 * One place for how a number looks in this app.
 *
 * The screens had a mix of English digits (browser default) and Arabic-Indic
 * digits (ar-EG), so the same amount read differently on two pages. Everything
 * goes through here so a change of style is one edit, not a hunt.
 */

const AR_LOCALE = "ar-EG";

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
