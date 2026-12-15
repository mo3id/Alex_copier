/**
 * Product-name rules shared by the server and the screens.
 *
 * Kept free of Prisma on purpose: the products page needs the same
 * normalisation and the same wording the API answers with, and importing
 * lib/product-uniqueness there would pull the database client into the bundle.
 */
export function normalizeProductName(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase();
}

export function duplicateProductMessage(name: string | null | undefined, locale: "ar" | "en" = "ar"): string {
  const trimmed = (name ?? "").trim();
  return locale === "en"
    ? `A product named "${trimmed}" already exists in this company. Rename it, or edit the existing product instead of adding a new one.`
    : `يوجد بالفعل منتج بنفس الاسم «${trimmed}» في نفس الشركة. غيّر الاسم، أو عدّل المنتج الموجود بدل إضافة منتج جديد.`;
}
