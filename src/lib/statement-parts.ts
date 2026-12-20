// Shared shape of the customer statement. Kept apart from customer-statement.ts
// so a client component can import the types and the part keys without pulling
// the Prisma client into the browser bundle.

export type StatementRowType = "SALE" | "CASH_RECEIPT" | "PAYMENT" | "RETURN" | "SETTLEMENT" | "TRADE_IN" | "CONTRACT_COLLECTION" | "SALE_COLLECTION";

export interface StatementRow {
  id: string;
  type: StatementRowType;
  date: string; // ISO datetime used for display + sort
  ref: string | null; // human reference (order number / settlement number / notes / reason)
  description: string | null;
  debit: number; // column value: money that increases the customer's debt (مدين)
  credit: number; // column value: money that reduces the customer's debt (دائن)
  amount: number; // derived signed movement (debit - credit): positive increases the debt
  balance: number; // running debt balance after this row
  finalized: boolean; // whether this row participates in the running balance
  companyId: string | null; // the company the movement was posted to, when it names one
}

/**
 * One part of the customer's account. Every row belongs to exactly one part, so
 * the parts always add up to the consolidated statement:
 *  - COMPANY: the movements posted to that company (its own invoices, payments,
 *    returns and settlements).
 *  - UNASSIGNED: movements saved without a company. They stay visible under
 *    «بدون شركة» instead of being folded into a company they were never posted to.
 *  - OPENING: the part of the debt that the recorded movements do not explain
 *    (imported balances, historical drift). It belongs to the account, not to a
 *    company, so it only rides on the consolidated view.
 */
export type StatementPartKind = "COMPANY" | "UNASSIGNED" | "OPENING";

export interface StatementPart {
  key: string;
  kind: StatementPartKind;
  companyId: string | null;
  companyName: string | null;
  rowCount: number;
  totalBilled: number;
  totalPaid: number;
  closingBalance: number;
  creditBalance: number;
}

/** The company a part belongs to, as its own record holds it: the printed
 *  statement carries the identity of the company it is issued for. */
export interface StatementCompany {
  id: string;
  name: string;
  nameAr: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  taxNumber: string | null;
  tradeRegister: string | null;
}

export interface CustomerStatement {
  customerId: string;
  customerName: string;
  companyName: string | null;
  phone: string | null;
  rows: StatementRow[];
  openingBalance: number;
  totalBilled: number; // total billed inside the selected parts
  totalPaid: number; // total credited inside the selected parts
  creditBalance: number; // money under the customer's account when closingBalance is negative
  closingBalance: number;
  /** What the customer card says is still owed. */
  cardBalance: number;
  /** closingBalance - cardBalance. Zero on a clean account; named when it is not. */
  cardDifference: number;
  /** Every part of the account, whatever the current selection is. */
  parts: StatementPart[];
  /** The part keys this response covers. Empty means the whole account. */
  selectedPartKeys: string[];
  /** True when the caller narrowed the statement to a set of companies. */
  filtered: boolean;
  /** Debt the recorded movements do not explain. Only rides on the consolidated view. */
  unallocatedOpening: number;
  /** The records behind the parts' company names. */
  companies: StatementCompany[];
}

export interface StatementOptions {
  /**
   * Company ids to include. A null entry selects the movements that carry no
   * company. An empty list (or omitting the option) means the whole account.
   */
  companyIds?: (string | null)[];
  /**
   * The language the statement is read in. It decides the few row descriptions
   * the server writes itself, so an English statement does not carry Arabic
   * lines in the middle of it.
   */
  locale?: "ar" | "en";
}

export const UNASSIGNED_PART_KEY = "__unassigned__";
export const OPENING_PART_KEY = "__opening__";
