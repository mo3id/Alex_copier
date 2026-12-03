export interface NamedProduct {
  id: string;
  companyId: string;
  name: string;
}

export function hasProductNameConflict(
  products: NamedProduct[],
  input: { name: string; companyId: string; editingId?: string | null },
): boolean {
  const normalizedName = input.name.trim().toLocaleLowerCase();
  if (!normalizedName || !input.companyId) return false;
  return products.some((product) =>
    product.id !== input.editingId &&
    product.companyId === input.companyId &&
    product.name.trim().toLocaleLowerCase() === normalizedName,
  );
}
