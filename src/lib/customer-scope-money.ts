/**
 * What a customer's balance is inside one company.
 *
 * The customer list is one shared list across the group, but the money is not:
 * a reader whose account is tied to a company sees that company's balance for
 * the customer, taken from its own ledger row, and nothing at all when the
 * customer has no ledger row there. The customer's running total across every
 * company (`remainingDebt`) belongs to the group, not to him.
 */
export function balanceInCompany(
  ledgers: { companyId?: string | null; balance: number }[] | null | undefined,
  companyId: string,
): number {
  const own = (ledgers ?? []).find((ledger) => ledger.companyId === companyId);
  return own?.balance ?? 0;
}
