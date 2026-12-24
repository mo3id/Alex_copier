import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { issueStatementToken } from "@/lib/statement-token";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("customers", "share");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const customer = await prisma.customer.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    // The link opens this customer's statement to anyone holding it, so it may
    // only be issued by someone who works in the customer's company.
    const foreignCustomer = crossCompanyResponse(actor as CompanyScopedActor, customer.companyId);
    if (foreignCustomer) return foreignCustomer;

    // Always re-issue: this endpoint doubles as the "cancel the link" button,
    // because issuing a new token kills the previous one.
    const issued = issueStatementToken();
    await prisma.customer.update({ where: { id }, data: issued });
    return NextResponse.json({
      token: issued.statementToken,
      expiresAt: issued.statementTokenExpiresAt.toISOString(),
    });
  } catch {
    return NextResponse.json({ error: "تعذر إنشاء رابط كشف الحساب. أعد المحاولة.", code: "STATEMENT_LINK_FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
