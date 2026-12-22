import { prisma } from "@/lib/prisma";
import { MIN_PHONE_KEY_LENGTH, phoneKey, type PhoneOwner } from "@/lib/phone-duplicate";

export interface PhoneOwnerExclusions {
  /** The record being edited: it is not a duplicate of itself. */
  excludeCustomerId?: string | null;
  excludeSupplierId?: string | null;
}

/**
 * Every customer and supplier that already carries this number.
 *
 * The comparison runs in code, not in SQL: the same number is stored in half a
 * dozen shapes, so a `contains` on the raw column misses most of them. The rows
 * are two columns wide (name and phone), and this only runs when a form is
 * saved, so reading the whole contact file is the cheaper and the correct side.
 */
export async function findPhoneOwners(
  phone: string | null | undefined,
  exclusions: PhoneOwnerExclusions = {},
): Promise<PhoneOwner[]> {
  const key = phoneKey(phone);
  if (key.length < MIN_PHONE_KEY_LENGTH) return [];

  const [customers, suppliers] = await Promise.all([
    prisma.customer.findMany({
      where: { phone: { not: null } },
      select: { id: true, name: true, phone: true },
    }),
    prisma.supplier.findMany({
      where: { phone: { not: null } },
      select: { id: true, name: true, phone: true },
    }),
  ]);

  const owners: PhoneOwner[] = [];
  for (const customer of customers) {
    if (exclusions.excludeCustomerId && customer.id === exclusions.excludeCustomerId) continue;
    if (phoneKey(customer.phone) !== key) continue;
    owners.push({ kind: "customer", id: customer.id, name: customer.name });
  }
  for (const supplier of suppliers) {
    if (exclusions.excludeSupplierId && supplier.id === exclusions.excludeSupplierId) continue;
    if (phoneKey(supplier.phone) !== key) continue;
    owners.push({ kind: "supplier", id: supplier.id, name: supplier.name });
  }
  return owners;
}
