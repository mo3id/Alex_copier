import { NextResponse } from "next/server";
import { withApiErrors } from "@/lib/api-errors";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, resolveTreasuryListScope } from "@/lib/company-scope";
import { getTreasuryPartyBalance } from "@/lib/treasury-party-balance";
import type { TreasuryPartyType, TreasuryVoucherType } from "@/generated/prisma/client";

const SUPPORTED_PARTY_TYPES: readonly TreasuryPartyType[] = [
  "CUSTOMER",
  "SUPPLIER",
  "EMPLOYEE",
  "INVESTOR",
  "MAINTENANCE_CONTRACT",
  "RENTAL",
];

async function GET__raw(request: Request) {
  const user = await requirePageAccess("treasury");
  if (!user) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
      { status: authed ? 403 : 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const scope = resolveTreasuryListScope(user, searchParams.get("companyId"));
  if (scope.forbidden) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }

  const companyId = scope.singleCompanyId;
  if (!companyId) {
    return NextResponse.json(
      { error: "يجب تحديد الشركة", code: "COMPANY_REQUIRED" },
      { status: 400 },
    );
  }
  if (!canActInTreasuryCompany(user, companyId)) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" },
      { status: 403 },
    );
  }

  const partyType = searchParams.get("partyType") as TreasuryPartyType | null;
  const partyId = searchParams.get("partyId")?.trim();
  const voucherTypeParam = searchParams.get("voucherType");
  const voucherType: TreasuryVoucherType | undefined =
    voucherTypeParam === "RECEIPT" || voucherTypeParam === "PAYMENT" ? voucherTypeParam : undefined;

  if (!partyType || !SUPPORTED_PARTY_TYPES.includes(partyType) || !partyId) {
    return NextResponse.json(
      { error: "يجب تحديد نوع الجهة والطرف", code: "PARTY_REQUIRED" },
      { status: 400 },
    );
  }

  const summary = await getTreasuryPartyBalance({
    companyId,
    partyType,
    partyId,
    voucherType,
  });

  if (!summary) {
    return NextResponse.json(
      { error: "الطرف غير موجود أو لا يتبع هذه الشركة", code: "PARTY_NOT_FOUND" },
      { status: 404 },
    );
  }

  return NextResponse.json(summary);
}

export const GET = withApiErrors(GET__raw);
