const TEST_COMPANY_NAME_RE = /(?:^|\s)(?:تيست|test)(?:\s|$|\d)/i;

export function isTestCompanyName(name?: string | null): boolean {
  if (!name) return false;
  return TEST_COMPANY_NAME_RE.test(name.trim());
}

/**
 * Picks the default company for a create dialog:
 * 1. An explicit preferred company (the active filter, the record being edited,
 *    or the customer's own company).
 * 2. The only company in the list, when the reader's list holds exactly one —
 *    that is their own company, because the list is scoped to them.
 * 3. Otherwise nothing: a reader who may pick between several companies has to
 *    choose, instead of the form quietly filing the record under a real company
 *    they never looked at. This used to return "the first non-test company",
 *    which is how a cash receipt opened on «شركة القطاعي».
 */
export function pickDefaultCompanyId<
  T extends { id: string; name?: string | null; nameAr?: string | null },
>(companies: T[], preferredId?: string | null): string {
  if (preferredId && companies.some((c) => c.id === preferredId)) {
    return preferredId;
  }
  return companies.length === 1 ? companies[0].id : "";
}
