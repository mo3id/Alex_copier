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
  { code: "5001", name: "مصروف الرواتب والأجور", accountType: "EXPENSE", hrField: "payrollExpenseAccountId" },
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

  return { created, existing: alreadyThere, linkedHrFields };
}
