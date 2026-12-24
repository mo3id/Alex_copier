import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { ownEngineerId } from "@/lib/engineer-scope";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requirePageAccess("copierTests");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id: customerId } = await params;

    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, engineerId: true, companyId: true },
    });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود" }, { status: 404 });
    }

    // Engineers may only read tests of their assigned customers.
    const role = (user as { role?: string }).role;
    if (role === "ENGINEER") {
      const mine = await ownEngineerId((user as { id?: string }).id);
      if (!mine || customer.engineerId !== mine) {
        return NextResponse.json({ error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" }, { status: 403 });
      }
    }

    // The tests belong to the customer, and the customer belongs to a company.
    const foreignCustomer = crossCompanyResponse(user as CompanyScopedActor, customer.companyId);
    if (foreignCustomer) return foreignCustomer;

    const latest = await prisma.copierTest.findFirst({
      where: { customerId },
      include: {
        engineer: { select: { id: true, name: true } },
        machine: { select: { id: true, serialNumber: true, model: true } },
      },
      orderBy: [{ testDate: "desc" }, { createdAt: "desc" }],
    });
    if (!latest) {
      return NextResponse.json({ error: "لا يوجد اختبارات لهذا العميل", code: "NO_TESTS" }, { status: 404 });
    }
    return NextResponse.json(latest);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
