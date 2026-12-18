import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { withApiErrors, authFailure } from "@/lib/api-errors";

/**
 * TEMPORARY. Binds each accounting role to a real account for one company, so
 * posting stops relying on fixed codes. Built on 18 Dec 2026 for the three
 * companies that have a chart, and removed from main straight after.
 *
 * It never creates an account: a code that is not already in that company's
 * chart is reported as missing and left unbound, so nothing is invented.
 */
const ROLE_CODES: Record<string, string[]> = {
  CASH: ["1001", "1002"],
  CUSTOMER_RECEIVABLE: ["1100"],
  INVENTORY: ["1200"],
  SUPPLIER_PAYABLE: ["2001"],
  SALES_REVENUE: ["4001"],
  COGS: ["5001"],
};

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const dryRun = body?.dryRun !== false;
  const companyId = typeof body?.companyId === "string" ? body.companyId : null;
  if (!companyId) return NextResponse.json({ error: "companyId مطلوب" }, { status: 400 });

  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
  if (!company) return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 404 });

  const accounts = await prisma.account.findMany({
    where: { companyId },
    select: { id: true, code: true, name: true, isActive: true },
  });
  const byCode = new Map(accounts.map((a) => [a.code, a]));

  const plan: { role: string; code: string | null; account: string | null; status: string }[] = [];
  for (const [role, codes] of Object.entries(ROLE_CODES)) {
    const found = codes.map((c) => byCode.get(c)).find((a) => a && a.isActive) ?? null;
    plan.push({
      role,
      code: found?.code ?? null,
      account: found ? `${found.code} — ${found.name}` : null,
      status: found ? "bound" : "missing",
    });
  }

  if (dryRun) {
    return NextResponse.json({ dryRun: true, company: company.name, plan });
  }

  const written: string[] = [];
  for (const row of plan) {
    if (!row.account) continue;
    const account = accounts.find((a) => a.code === row.code);
    if (!account) continue;
    await prisma.accountingRoleMap.upsert({
      where: { companyId_role: { companyId, role: row.role as never } },
      create: { companyId, role: row.role as never, accountId: account.id },
      update: { accountId: account.id },
    });
    written.push(row.role);
  }

  return NextResponse.json({ company: company.name, written, plan });
}

export const POST = withApiErrors(POST__raw);
