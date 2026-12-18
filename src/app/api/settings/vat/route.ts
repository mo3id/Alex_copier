import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import { getGlobalVatRate } from "@/lib/vat-settings";
import { REFERENCE_TAGS, cachedReference } from "@/lib/reference-cache";

export async function GET() {
  const user = await requireAuth();
  if (!user) return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
  const defaultVatRate = await cachedReference(["settings-vat"], REFERENCE_TAGS.vat, getGlobalVatRate);
  return NextResponse.json({ defaultVatRate });
}
