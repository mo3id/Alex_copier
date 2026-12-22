import { prisma } from "@/lib/prisma";
import { getCompanyHrSettings } from "@/lib/services/hr/hr-settings-service";
type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";

/**
 * The accounts the rest of the system already looks for by code.
 *
 * The payroll lock refuses to run until a company maps these, the purchase
 * posting looks for cash/stock/payables, and nothing in the app could create
 * them — so a new company could never close a month. This list is the minimum
 * set that makes those paths work, and it is deliberately small: no engine, no
 * periods, no opening balances.
 */
export interface StandardAccount {
  code: string;
  name: string;
  accountType: AccountType;
  /** The HrSettings field this account fills, when the payroll needs it. */
  hrField?:
    | "payrollExpenseAccountId"
    | "salariesPayableAccountId"
    | "treasuryAccountId"
    | "advancesAccountId"
    | "socialInsuranceAccountId"
    | "taxAuthorityAccountId";
  /** The accounting role this account fills for the journal layer. */
  accountingRole?:
    | "CUSTOMER_RECEIVABLE"
    | "SUPPLIER_PAYABLE"
    | "SALES_REVENUE"
    | "VAT_OUTPUT"
    | "VAT_INPUT"
    | "INVENTORY"
    | "COGS"
    | "CASH"
    | "CUSTOMER_ADVANCE"
    | "SUPPLIER_ADVANCE"
    | "PURCHASE_VARIANCE";
}

export const STANDARD_ACCOUNTS: StandardAccount[] = [
  { code: "1001", name: "الصندوق", accountType: "ASSET" },
  { code: "1002", name: "الخزينة / البنك", accountType: "ASSET", hrField: "treasuryAccountId" },
  { code: "1200", name: "المخزون", accountType: "ASSET" },
  { code: "1201", name: "سلف الموظفين", accountType: "ASSET", hrField: "advancesAccountId" },
  { code: "2001", name: "الدائنون", accountType: "LIABILITY" },
  { code: "2002", name: "مستحقات العاملين / الرواتب الدائنة", accountType: "LIABILITY", hrField: "salariesPayableAccountId" },
  { code: "2003", name: "التأمينات الاجتماعية", accountType: "LIABILITY", hrField: "socialInsuranceAccountId" },
  { code: "2004", name: "مصلحة الضرائب / كسب العمل", accountType: "LIABILITY", hrField: "taxAuthorityAccountId" },
  // 5001 is cost of goods sold in every company that already trades, and 5002
  // is their admin expenses. Payroll gets its own 5101, which is where the
  // three companies keep it too.
  { code: "5001", name: "تكلفة البضاعة المباعة", accountType: "EXPENSE", accountingRole: "COGS" },
  // A purchase return relieves inventory at the cost actually received and
  // settles the supplier at the return's own value; the difference is a price
  // difference, never a silent change to inventory or to this period's profit.
  // It can sit on either side, so the account is neither purely a cost nor a
  // gain: a credit means the supplier refunded above cost.
  { code: "5003", name: "فروق أسعار المشتريات", accountType: "EXPENSE", accountingRole: "PURCHASE_VARIANCE" },
  // The sales side: a sale needs a receivable, revenue and the output VAT it
  // collects, so every flow can post an entry without a hardcoded code.
  { code: "1100", name: "العملاء / المدينون", accountType: "ASSET", accountingRole: "CUSTOMER_RECEIVABLE" },
  { code: "4001", name: "إيرادات المبيعات", accountType: "REVENUE", accountingRole: "SALES_REVENUE" },
  { code: "2101", name: "ضريبة المبيعات المستحقة", accountType: "LIABILITY", accountingRole: "VAT_OUTPUT" },
  { code: "5002", name: "مصاريف إدارية", accountType: "EXPENSE" },
  { code: "5101", name: "مصروف الرواتب والأجور والبدلات", accountType: "EXPENSE", hrField: "payrollExpenseAccountId" },
  // Opening balances look for 3900 by code and refuse to post without it, so a
  // company seeded from this list could never open its books. It is the equity
  // side of the one opening entry, and nothing else writes to it.
  { code: "3900", name: "أرصدة افتتاحية", accountType: "EQUITY" },
  // Stock corrections: a manual increase credits this account, a manual decrease
  // debits it, so the inventory account always matches the shelves.
  { code: "5901", name: "أرباح/خسائر تسوية المخزون", accountType: "EXPENSE" },
  // The workshop keeps its own cash and result: every confirmed movement posts
  // its own entry, and closing the day only transfers the cash to the company.
  { code: "1003", name: "خزنة الورشة", accountType: "ASSET" },
  { code: "4101", name: "إيرادات الورشة", accountType: "REVENUE" },
  { code: "5102", name: "مصروفات الورشة", accountType: "EXPENSE" },
  // A cash settlement posts its difference here. Without it the settlement route
  // refused every new company with a chart seeded from this list.
  { code: "5900", name: "فروق التسويات النقدية", accountType: "EXPENSE" },
  // Money taken from a customer before it is owed: a receipt bigger than the
  // debt is a liability to them, not a negative receivable.
  { code: "2102", name: "دفعات مقدمة من عملاء", accountType: "LIABILITY", accountingRole: "CUSTOMER_ADVANCE" },
  // The mirror on the supplier side: paid before the invoice is due.
  { code: "1103", name: "دفعات مقدمة لموردين", accountType: "ASSET", accountingRole: "SUPPLIER_ADVANCE" },
];

export interface SeedResult {
  created: { code: string; name: string }[];
  existing: { code: string; name: string }[];
  linkedHrFields: string[];
}

/**
 * Create any missing standard accounts for a company and point its payroll
 * settings at them.
 *
 * Safe to run twice: an account is matched by its code, existing accounts are
 * never renamed, rewritten or deactivated, and an HR field that is already set
 * keeps its value. Companies that already have accounts are untouched beyond
 * the codes they were missing.
 */
export async function ensureStandardAccounts(companyId: string): Promise<SeedResult> {
  const existing = await prisma.account.findMany({
    where: { companyId },
    select: { id: true, code: true, name: true },
  });
  const byCode = new Map(existing.map((account) => [account.code, account]));

  const created: SeedResult["created"] = [];
  const alreadyThere: SeedResult["existing"] = [];

  for (const standard of STANDARD_ACCOUNTS) {
    const found = byCode.get(standard.code);
    if (found) {
      alreadyThere.push({ code: found.code, name: found.name });
      continue;
    }
    const row = await prisma.account.create({
      data: { companyId, code: standard.code, name: standard.name, accountType: standard.accountType },
      select: { id: true, code: true, name: true },
    });
    byCode.set(row.code, row);
    created.push({ code: row.code, name: row.name });
  }

  // Link the payroll settings to whichever accounts now hold those codes. Only
  // empty fields are filled, so a company that already chose its accounts keeps
  // its choice.
  // A brand-new company has no HR settings row yet; the same read the HR screen
  // uses creates it with the defaults, so the mapping lands on a real row.
  await getCompanyHrSettings(companyId);
  const settings = await prisma.hrSetting.findUnique({ where: { companyId } });
  const linkedHrFields: string[] = [];
  if (settings) {
    const patch: Record<string, string> = {};
    for (const standard of STANDARD_ACCOUNTS) {
      if (!standard.hrField) continue;
      const account = byCode.get(standard.code);
      if (!account) continue;
      const current = settings[standard.hrField];
      if (!current) {
        patch[standard.hrField] = account.id;
        linkedHrFields.push(standard.hrField);
      }
    }
    if (Object.keys(patch).length > 0) {
      await prisma.hrSetting.update({ where: { companyId }, data: patch });
    }
  }

  // Map each accounting role to the company's own account, so the journal layer
  // reads data rather than a fixed code. Roles already mapped keep their account.
  const roleCodes: { role: string; code: string }[] = [
    { role: "CUSTOMER_RECEIVABLE", code: "1100" },
    { role: "SUPPLIER_PAYABLE", code: "2001" },
    { role: "SALES_REVENUE", code: "4001" },
    { role: "VAT_OUTPUT", code: "2101" },
    { role: "INVENTORY", code: "1200" },
    { role: "COGS", code: "5001" },
    { role: "CASH", code: "1001" },
    { role: "PURCHASE_VARIANCE", code: "5003" },
  ];
  for (const { role, code } of roleCodes) {
    const account = byCode.get(code);
    if (!account) continue;
    await prisma.accountingRoleMap.upsert({
      where: { companyId_role: { companyId, role } },
      update: {},
      create: { companyId, role, accountId: account.id },
    });
  }

  return { created, existing: alreadyThere, linkedHrFields };
}
