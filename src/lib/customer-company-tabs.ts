export const NO_COMPANY_TAB = "__no_company__";

export interface CustomerWithCompanyLedgers {
  companyIds?: string[] | null;
  ledgers?: { balance: number; companyId?: string | null }[] | null;
  remainingDebt?: number | null;
}

export function customerCompanyIds(customer: CustomerWithCompanyLedgers): string[] {
  if (Array.isArray(customer.companyIds)) {
    return [...new Set(customer.companyIds.filter((id): id is string => Boolean(id)))];
  }
  const ids = (customer.ledgers ?? [])
    .map((ledger) => ledger.companyId)
    .filter((id): id is string => Boolean(id));
  return [...new Set(ids)];
}

export function isCustomerInCompanyTab(customer: CustomerWithCompanyLedgers, tab: string): boolean {
  if (!tab) return true;
  if (tab === NO_COMPANY_TAB) return customerCompanyIds(customer).length === 0;
  return customerCompanyIds(customer).includes(tab);
}

export function customersForCompany<T extends CustomerWithCompanyLedgers>(customers: T[], companyId: string): T[] {
  return customers.filter((customer) => customerCompanyIds(customer).includes(companyId));
}

export function balanceForCompanyTab(customer: CustomerWithCompanyLedgers, tab: string): number {
  if (!tab || tab === NO_COMPANY_TAB) return customer.remainingDebt || 0;
  return customer.ledgers?.find((ledger) => ledger.companyId === tab)?.balance ?? 0;
}

export function countCustomersByCompanyTab<T extends CustomerWithCompanyLedgers>(
  customers: T[],
  tabs: string[],
  matches: (customer: T, tab: string) => boolean = (customer, tab) =>
    isCustomerInCompanyTab(customer, tab),
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tab of tabs) counts[tab] = 0;
  for (const customer of customers) {
    for (const tab of tabs) {
      if (matches(customer, tab)) counts[tab] += 1;
    }
  }
  return counts;
}

export function sumCustomerCompanyTabs(counts: Record<string, number>, tabs: string[]): number {
  // The empty tab is the aggregate "all customers" filter, not a company tab.
  return tabs.reduce((total, tab) => total + (tab ? counts[tab] ?? 0 : 0), 0);
}
