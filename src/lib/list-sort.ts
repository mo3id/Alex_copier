/**
 * فرز القوائم من السيرفر.
 *
 * The audit log alone is 6,101 rows across 611 pages, so sorting the page in
 * hand would sort 10 rows and lie about the rest. Every list therefore sends a
 * field and a direction, the server orders the whole set before it pages it,
 * and a field the list does not offer falls back to the default instead of
 * reaching Prisma as a column name from the query string.
 */
export type SortDir = "asc" | "desc";

export interface SortSpec {
  field: string;
  dir: SortDir;
}

export const SORT_PARAM = "sort";
export const DIR_PARAM = "dir";

/** Which way a field sorts the first time it is clicked. */
export function defaultDirFor(field: string, dateFields: readonly string[] = []): SortDir {
  // A date is read newest first; a name or an amount reads smallest first.
  return dateFields.includes(field) ? "desc" : "asc";
}

/**
 * The sort a request asks for, or the list's default when it asks for a field
 * the list does not have. An unknown field is ignored, never passed through.
 */
export function resolveSort(
  params: { get(name: string): string | null },
  allowed: readonly string[],
  fallback: SortSpec,
): SortSpec {
  const raw = (params.get(SORT_PARAM) ?? "").trim();
  // A field the list does not offer is not a request this list can honour, so
  // the whole default comes back rather than its field with someone else's
  // direction attached.
  if (!allowed.includes(raw)) return { ...fallback };
  const dirRaw = (params.get(DIR_PARAM) ?? "").trim().toLowerCase();
  const dir: SortDir = dirRaw === "asc" || dirRaw === "desc" ? dirRaw : "asc";
  return { field: raw, dir };
}

/**
 * The Prisma orderBy for a sort, so a column name never comes from the query.
 * Each list names its own columns: `{ createdAt: { createdAt: "desc" } }`.
 */
export function orderByOf(
  sort: SortSpec,
  columns: Record<string, Record<string, SortDir>>,
): Record<string, Record<string, SortDir>> {
  const column = columns[sort.field];
  if (!column) throw new Error(`no sortable column for ${sort.field}`);
  const [path] = Object.keys(column);
  if (!path) throw new Error(`no sortable column for ${sort.field}`);
  const inner = column[path] as unknown;
  // A plain column: { amount: "asc" }. A relation: { customer: { name: "asc" } }.
  if (inner && typeof inner === "object") {
    const [leaf] = Object.keys(inner as Record<string, SortDir>);
    return { [path]: { [leaf]: sort.dir } };
  }
  return { [path]: sort.dir } as unknown as Record<string, Record<string, SortDir>>;
}

/** What the next request asks for when a header is clicked. */
export function nextSort(current: SortSpec, field: string, dateFields: readonly string[] = []): SortSpec {
  if (current.field !== field) return { field, dir: defaultDirFor(field, dateFields) };
  return { field, dir: current.dir === "asc" ? "desc" : "asc" };
}

/** The query string a header click produces, keeping every other filter. */
export function sortQuery(params: URLSearchParams, next: SortSpec): string {
  const copy = new URLSearchParams(params.toString());
  copy.set(SORT_PARAM, next.field);
  copy.set(DIR_PARAM, next.dir);
  // A new order starts at the first page: page 40 of the old order is not a
  // page of the new one.
  copy.delete("page");
  return copy.toString();
}
