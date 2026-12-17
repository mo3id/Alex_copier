export const NO_COMPANY_TAB = "__no_company__";
/** Debt that the customer's movements do not attribute to any company. */
export const UNALLOCATED_TAB = "__unallocated__";

export interface CustomerWithCompanyLedgers {
  companyIds?: string[] | null;
  ledgers?: { balance: number; companyId?: string | null }[] | null;
  remainingDebt?: number | null;
  /** Per-company balances built from the customer's movements (server-side). */
  companyBalances?: { balance: number; companyId?: string | null }[] | null;
  /** The part of remainingDebt that no company's movements explain. */
  unallocatedBalance?: number | null;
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
  if (tab === UNALLOCATED_TAB) return Math.abs(customer.unallocatedBalance ?? 0) > 0.005;
  return customerCompanyIds(customer).includes(tab);
}

export function customersForCompany<T extends CustomerWithCompanyLedgers>(customers: T[], companyId: string): T[] {
  return customers.filter((customer) => customerCompanyIds(customer).includes(companyId));
}

/**
 * The balance shown for one company tab.
 *
 * `companyBalances` (built from the movements) wins when the caller has it: the
 * CustomerLedger column is a cache that drifted for 50 customers, while the
 * movements are what the statement reconciles against. The ledger stays as the
 * fallback for callers that only ask for ledgers.
 */
export function balanceForCompanyTab(customer: CustomerWithCompanyLedgers, tab: string): number {
  if (!tab || tab === NO_COMPANY_TAB) return customer.remainingDebt || 0;
  if (tab === UNALLOCATED_TAB) return customer.unallocatedBalance || 0;
  const computed = customer.companyBalances?.find((row) => row.companyId === tab)?.balance;
  if (computed !== undefined) return computed;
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
