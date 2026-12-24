import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

// Locations belong to a customer; service requests and machines reference them.
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("customers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { id } = await params;
    const customer = await prisma.customer.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 404 });
    }
    const foreignCustomer = crossCompanyResponse(actor as CompanyScopedActor, customer.companyId);
    if (foreignCustomer) return foreignCustomer;


    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      return NextResponse.json({ error: "اسم الفرع مطلوب", code: "LOCATION_NAME_REQUIRED" }, { status: 400 });
    }

    const optionalText = (value: unknown): string | null =>
      typeof value === "string" && value.trim() !== "" ? value.trim() : null;

    const location = await prisma.customerLocation.create({
      data: {
        customerId: id,
        name,
        address: optionalText(body.address),
        city: optionalText(body.city),
        governorate: optionalText(body.governorate),
        phone: optionalText(body.phone),
      },
    });

    return NextResponse.json(location, { status: 201 });
  } catch (error) {
    console.error("[customer-locations] POST failed:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
