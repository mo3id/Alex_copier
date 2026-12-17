import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { issueStatementToken } from "@/lib/statement-token";

async function POST__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireAction("engineers", "share");
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        {
          error: authed ? "Forbidden" : "Unauthorized",
          code: authed ? "FORBIDDEN" : "UNAUTHORIZED",
        },
        { status: authed ? 403 : 401 },
      );
    }
    const { id } = await params;
    const engineer = await prisma.engineer.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!engineer) {
      return NextResponse.json({ error: "المهندس غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    // Always re-issue: this endpoint doubles as the "cancel the link" button,
    // because issuing a new token kills the previous one.
    const issued = issueStatementToken();
    await prisma.engineer.update({ where: { id }, data: issued });
    return NextResponse.json({
      token: issued.statementToken,
      expiresAt: issued.statementTokenExpiresAt.toISOString(),
    });
  } catch {
    return NextResponse.json(
      { error: "تعذر إنشاء رابط كشف الحساب. أعد المحاولة.", code: "STATEMENT_LINK_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
