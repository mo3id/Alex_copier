import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { importProductsCsv } from "@/lib/products-import";
import { base64ToBytes, xlsxToCsv } from "@/lib/xlsx-import";

/**
 * Bulk-creates products from a CSV in the shape the products page exports. The
 * company comes from the `companyName` column, so one file can carry a whole
 * catalogue and still land each row against the right owner. The work itself is
 * in lib/products-import, shared with the catalogue loader.
 */
async function POST__raw(request: Request) {
  try {
    const user = await requireAction("products", "import");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }

    const body = await request.json();

    // A workbook the page exported is accepted as-is; the reader turns its first
    // sheet into the same CSV text the header matching already understands.
    let csv: string | null = typeof body?.csv === "string" ? body.csv : null;
    if ((!csv || csv.trim() === "") && typeof body?.xlsx === "string" && body.xlsx.trim() !== "") {
      try {
        csv = xlsxToCsv(base64ToBytes(body.xlsx));
      } catch (error) {
        const message = error instanceof Error ? error.message : "ملف إكسل غير صالح";
        return NextResponse.json({ error: message, code: "INVALID_WORKBOOK" }, { status: 400 });
      }
    }
    if (!csv || csv.trim() === "") {
      return NextResponse.json({ error: "الملف فاضي أو مش مقروء", code: "EMPTY_FILE" }, { status: 400 });
    }

    // "preview" checks the file and writes nothing; the dialog only offers the
    // commit once the client has seen how many rows would land.
    const mode = body?.mode === "commit" ? "commit" : "preview";
    const result = await importProductsCsv(csv, { preview: mode === "preview" });
    return NextResponse.json({ ...result, mode });
  } catch (error) {
    console.error("Product import failed:", error);
    return NextResponse.json(
      { error: "تعذر استيراد المنتجات. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.", code: "IMPORT_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
