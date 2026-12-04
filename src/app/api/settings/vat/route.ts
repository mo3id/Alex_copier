import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import { getGlobalVatRate } from "@/lib/vat-settings";

export async function GET() {
  const user = await requireAuth();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const defaultVatRate = await getGlobalVatRate();
  return NextResponse.json({ defaultVatRate });
}
