import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";

async function POST__raw(request: Request) {
  try {
    const user = await requireAction("machines", "import");
    if (!user) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }

    const body = await request.json();
    if (typeof body?.csv !== "string" || body.csv.trim() === "") {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // "preview" checks the file and writes nothing; the dialog only offers the
    // commit once the client has seen how many rows would land.
    const mode = body?.mode === "commit" ? "commit" : "preview";
    const parsed = parseCsvRecords(body.csv, "machines");
    const total = parsed.records.length;
    const summary = (errors: ImportError[], created = 0) => {
      const rejectedRows = new Set(errors.filter((error) => error.row > 0).map((error) => error.row));
      return {
        created,
        errors,
        warnings: parsed.warnings,
        total,
        ready: Math.max(0, total - rejectedRows.size),
        rejected: rejectedRows.size,
        preview: mode === "preview",
      };
    };
    if (parsed.errors.length > 0) {
      return NextResponse.json(summary(parsed.errors));
    }

    const existing = await prisma.machine.findMany({
      select: { serialNumber: true },
    });
    const existingKeys = new Set(existing.map((m) => m.serialNumber.trim().toLowerCase()));

    const { valid, errors } = validateRecords("machines", parsed.records, { existingKeys });
    if (errors.length > 0 || valid.length === 0) {
      return NextResponse.json(summary(errors));
    }

    if (mode === "preview") {
      return NextResponse.json(summary([]));
    }

    const result = await prisma.machine.createMany({
      data: valid as { serialNumber: string; [key: string]: unknown }[],
    });

    return NextResponse.json(summary([], result.count));
  } catch (error) {
    console.error("Machine import failed:", error);
    return NextResponse.json(
      { error: "تعذر استيراد الماكينات. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.", code: "IMPORT_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
