import { MIN_PHONE_KEY_LENGTH, phoneKey, type PhoneOwner } from "@/lib/phone-duplicate";

/**
 * Ask the server who else carries this number, from a form that is about to be
 * saved. A failed check never blocks the save: the warning is there to help,
 * and a network hiccup must not stop the office from recording a customer.
 */
export async function fetchPhoneOwners(
  phone: string,
  exclusions: { customerId?: string | null; supplierId?: string | null } = {},
): Promise<PhoneOwner[]> {
  if (phoneKey(phone).length < MIN_PHONE_KEY_LENGTH) return [];
  const params = new URLSearchParams({ phone: phone.trim() });
  if (exclusions.customerId) params.set("excludeCustomerId", exclusions.customerId);
  if (exclusions.supplierId) params.set("excludeSupplierId", exclusions.supplierId);
  try {
    const res = await fetch(`/api/contacts/phone-check?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as { owners?: PhoneOwner[] } | null;
    return Array.isArray(data?.owners) ? data.owners : [];
  } catch {
    return [];
  }
}
