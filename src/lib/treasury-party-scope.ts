/**
 * Which company a voucher's party belongs to.
 *
 * The voucher pickers are scoped to the voucher's company, but the endpoint is
 * reachable on its own: a customer, supplier, employee, investor, contract or
 * expense category of another company would post the movement to the wrong
 * company's books while naming a party that company does not own.
 *
 * Every check answers "positively another company", never "unknown": a party
 * the caller cannot resolve (a missing row, a delegate that is not there) is
 * left to the posting path to deal with, so this guard can only ever refuse a
 * movement whose party is provably outside the company.
 */

type PartyKind =
  | "CUSTOMER"
  | "SUPPLIER"
  | "EMPLOYEE"
  | "INVESTOR"
  | "MAINTENANCE_CONTRACT"
  | "RENTAL"
  | "EXPENSE"
  | "OTHER";

interface PartyInput {
  customerId?: unknown;
  supplierId?: unknown;
  employeeId?: unknown;
  investorId?: unknown;
  contractId?: unknown;
  expenseCategoryId?: unknown;
}

/** The slice of the Prisma client this guard reads. Kept structural so tests can pass a fake. */
export interface PartyScopeClient {
  customer?: {
    findUnique?: (args: unknown) => Promise<unknown>;
  };
  supplier?: {
    findUnique?: (args: unknown) => Promise<unknown>;
  };
  employee?: {
    findUnique?: (args: unknown) => Promise<unknown>;
  };
  investor?: {
    findUnique?: (args: unknown) => Promise<unknown>;
  };
  contract?: {
    findUnique?: (args: unknown) => Promise<unknown>;
  };
  expenseCategory?: {
    findUnique?: (args: unknown) => Promise<unknown>;
  };
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function isPartyOfAnotherCompany(
  client: PartyScopeClient,
  companyId: string,
  partyType: string,
  body: PartyInput,
): Promise<boolean> {
  const kind = (partyType || "OTHER") as PartyKind;
  if (!companyId) return false;

  try {
    switch (kind) {
      case "CUSTOMER": {
        const id = str(body.customerId);
        if (!id || typeof client.customer?.findUnique !== "function") return false;
        const row = (await client.customer.findUnique({
          where: { id },
          select: { companyId: true, ledgers: { select: { companyId: true } } },
        })) as { companyId?: string | null; ledgers?: { companyId: string }[] } | null;
        if (!row) return false;
        // A customer with no company of its own is shared, and a customer that
        // already has a ledger in this company is a member of it however it was
        // created.
        if (!row.companyId || row.companyId === companyId) return false;
        return !(row.ledgers ?? []).some((ledger) => ledger?.companyId === companyId);
      }
      case "SUPPLIER": {
        const id = str(body.supplierId);
        if (!id || typeof client.supplier?.findUnique !== "function") return false;
        const row = (await client.supplier.findUnique({
          where: { id },
          select: { companyId: true },
        })) as { companyId?: string | null } | null;
        if (!row?.companyId) return false;
        return row.companyId !== companyId;
      }
      case "EMPLOYEE": {
        const id = str(body.employeeId);
        if (!id || typeof client.employee?.findUnique !== "function") return false;
        const row = (await client.employee.findUnique({
          where: { id },
          select: { companyId: true },
        })) as { companyId?: string | null } | null;
        if (!row?.companyId) return false;
        return row.companyId !== companyId;
      }
      case "INVESTOR": {
        const id = str(body.investorId);
        if (!id || typeof client.investor?.findUnique !== "function") return false;
        const row = (await client.investor.findUnique({
          where: { id },
          select: { companyId: true },
        })) as { companyId?: string | null } | null;
        if (!row?.companyId) return false;
        return row.companyId !== companyId;
      }
      case "MAINTENANCE_CONTRACT":
      case "RENTAL": {
        const id = str(body.contractId);
        if (!id || typeof client.contract?.findUnique !== "function") return false;
        const row = (await client.contract.findUnique({
          where: { id },
          select: { customer: { select: { companyId: true, ledgers: { select: { companyId: true } } } } },
        })) as
          | { customer?: { companyId?: string | null; ledgers?: { companyId: string }[] } | null }
          | null;
        const customer = row?.customer;
        if (!customer) return false;
        if (!customer.companyId || customer.companyId === companyId) return false;
        return !(customer.ledgers ?? []).some((ledger) => ledger?.companyId === companyId);
      }
      case "EXPENSE": {
        const id = str(body.expenseCategoryId);
        if (!id || typeof client.expenseCategory?.findUnique !== "function") return false;
        const row = (await client.expenseCategory.findUnique({
          where: { id },
          select: { companyId: true },
        })) as { companyId?: string | null } | null;
        if (!row?.companyId) return false;
        return row.companyId !== companyId;
      }
      default:
        return false;
    }
  } catch {
    // Never block a real voucher because the check itself failed.
    return false;
  }
}
