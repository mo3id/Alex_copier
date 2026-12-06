const TEST_COMPANY_NAME_RE = /(?:^|\s)(?:تيست|test)(?:\s|$|\d)/i;

export function isTestCompanyName(name?: string | null): boolean {
  if (!name) return false;
  return TEST_COMPANY_NAME_RE.test(name.trim());
}

/**
 * Picks a sensible default company for create dialogs:
 * 1. An explicit preferred company (e.g. active filter or session user's company)
 * 2. The first non-test company in the list
 * 3. Fallback to the first company if all are test companies
 */
export function pickDefaultCompanyId<
  T extends { id: string; name?: string | null; nameAr?: string | null },
>(companies: T[], preferredId?: string | null): string {
  if (preferredId && companies.some((c) => c.id === preferredId)) {
    return preferredId;
  }
  const realCompany = companies.find((c) => !isTestCompanyName(c.nameAr || c.name));
  return realCompany?.id || companies[0]?.id || "";
}
