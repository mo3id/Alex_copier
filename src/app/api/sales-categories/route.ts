import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { REFERENCE_TAGS, cachedReference, invalidateReference } from "@/lib/reference-cache";
import { crossCompanyResponse } from "@/lib/company-guard";

async function GET__raw() {
  try {
    const user = await requirePageAccess("sales");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const categories = await cachedReference(["sales-categories"], REFERENCE_TAGS.salesCategories, () =>
      prisma.salesCategory.findMany({
        include: { company: { select: { id: true, name: true } } },
        orderBy: { name: "asc" },
      }),
    );
    return NextResponse.json(categories, {
      headers: { "Cache-Control": "private, max-age=0, must-revalidate" },
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("sales", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const companyId = typeof body.companyId === "string" ? body.companyId : "";    const denied = crossCompanyResponse(actor, companyId);
    if (denied) return denied;


    if (!name || !companyId) {
      return NextResponse.json({ error: "اسم الفئة والشركة مطلوبان" }, { status: 400 });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة" }, { status: 400 });
    }

    const existing = await prisma.salesCategory.findFirst({ where: { companyId, name } });
    if (existing) {
      return NextResponse.json({ error: "هذه الفئة موجودة بالفعل" }, { status: 409 });
    }

    const category = await prisma.salesCategory.create({
      data: { name, companyId },
      include: { company: { select: { id: true, name: true } } },
    });
    invalidateReference(REFERENCE_TAGS.salesCategories);
    return NextResponse.json(category, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[sales-categories:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
