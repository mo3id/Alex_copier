import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePageAccess } from "@/lib/auth-helpers";

async function GET__raw() {
  try {
    const user = await requirePageAccess("workshop");
    if (!user) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    const where = { deletedAt: null };

    const [total, sales, replacements, returns, pendingReceipt] = await Promise.all([
      prisma.workshopPartMovement.count({ where }),
      prisma.workshopPartMovement.count({ where: { ...where, movementType: "SALE" } }),
      prisma.workshopPartMovement.count({ where: { ...where, movementType: "REPLACEMENT" } }),
      prisma.workshopPartMovement.count({ where: { ...where, movementType: "RETURN" } }),
      prisma.workshopPartMovement.count({ where: { ...where, receivedAt: null } }),
    ]);

    return NextResponse.json({
      total,
      sales,
      replacements,
      returns,
      pendingReceipt,
    });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
