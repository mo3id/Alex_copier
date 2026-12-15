import { prisma } from "@/lib/prisma";

/**
 * A product name is unique inside its company.
 *
 * Two companies may both stock "A4 toner", but one company must not hold the
 * same product twice: the duplicate then splits its stock and its history, and
 * a report that sums by name counts it twice. The importer already refused a
 * repeated name; the create and update endpoints did not, which is how the
 * catalogue ended up with duplicated rows.
 */
export function normalizeProductName(name: string | null | undefined): string {
  return (name ?? "").trim().toLowerCase();
}

export interface DuplicateProduct {
  id: string;
  name: string;
}

export async function findProductWithSameName(
  companyId: string,
  name: string,
  excludeId?: string,
): Promise<DuplicateProduct | null> {
  const wanted = normalizeProductName(name);
  if (!wanted) return null;
  // Only active rows hold the name. An archived duplicate keeps its row for the
  // history but must not stop the name being used again, which is also why the
  // database index is partial on isActive.
  const candidates = await prisma.product.findMany({
    where: { companyId, isActive: true, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true, name: true },
  });
  return candidates.find((candidate) => normalizeProductName(candidate.name) === wanted) ?? null;
}

export function duplicateProductMessage(name: string | null | undefined): string {
  return `يوجد بالفعل منتج بنفس الاسم «${(name ?? "").trim()}» في نفس الشركة. غيّر الاسم، أو عدّل المنتج الموجود بدل إضافة منتج جديد.`;
}
