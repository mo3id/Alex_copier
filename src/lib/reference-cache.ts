import { revalidateTag, unstable_cache } from "next/cache";

/**
 * The small reference lists that every screen reads and nobody edits: companies,
 * sales categories, the engineer pick list, the VAT rate.
 *
 * They were read from the database on every request — /sales alone called three
 * of them on every load — and they change maybe once a week. Caching them is
 * only safe if the write that changes each one drops the cached copy, so every
 * tag here has exactly one owner: the route that writes that data calls
 * `invalidateReference` with it, and a test holds each of those calls in place.
 *
 * Nothing user-scoped and nothing with money in it goes through this module.
 */
export const REFERENCE_TAGS = {
  companies: "reference:companies",
  salesCategories: "reference:sales-categories",
  engineers: "reference:engineers",
  vat: "reference:vat",
} as const;

export type ReferenceTag = (typeof REFERENCE_TAGS)[keyof typeof REFERENCE_TAGS];

/** How long a reference list may be served before it is read again. */
const REVALIDATE_SECONDS = 300;

export function cachedReference<T>(
  keyParts: string[],
  tag: ReferenceTag,
  load: () => Promise<T>,
): Promise<T> {
  return unstable_cache(load, keyParts, { tags: [tag], revalidate: REVALIDATE_SECONDS })();
}

/**
 * Drop the cached copy. Called by the write that changes the data.
 *
 * The second argument is Next 16's cacheLife profile: "max" expires the entry
 * for the tag as soon as it is next read, which is what "the data changed, read
 * it again" means here.
 */
export function invalidateReference(tag: ReferenceTag): void {
  revalidateTag(tag, "max");
}
