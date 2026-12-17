import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";

async function POST__raw(request: Request) {
  try {
    const user = await requireAction("suppliers", "import");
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
    const parsed = parseCsvRecords(body.csv, "suppliers");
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

    const [existingSuppliers, companies] = await Promise.all([
      prisma.supplier.findMany({ select: { name: true } }),
      prisma.company.findMany({ select: { id: true, name: true, nameAr: true } }),
    ]);
    const existingKeys = new Set(existingSuppliers.map((s) => s.name.trim().toLowerCase()));

    const companyByName = new Map<string, string>();
    for (const c of companies) {
      companyByName.set(c.name.trim().toLowerCase(), c.id);
      if (c.nameAr) companyByName.set(c.nameAr.trim().toLowerCase(), c.id);
    }

    // Resolve companyName -> companyId before validation
    const records = parsed.records.map((record) => {
      const key = (record.companyName || "").trim().toLowerCase();
      const companyId = companyByName.get(key);
      return { record, companyId };
    });

    const resolveErrors: ImportError[] = [];
    for (const { record, companyId } of records) {
      if (!companyId) {
        resolveErrors.push({
          row: Number(record.__row ?? 0),
          field: "companyName",
          message: `الشركة التابعة غير موجودة (${record.companyName}) — يجب أن تطابق اسم شركة قائمة في النظام`,
        });
      }
    }
    if (resolveErrors.length > 0) {
      return NextResponse.json(summary(resolveErrors));
    }

    const normalized = records.map(({ record, companyId }) => ({
      ...record,
      companyId: companyId as string,
    }));

    const { valid, errors } = validateRecords("suppliers", normalized, {
      existingKeys,
      passthroughKeys: ["companyId"],
    });
    if (errors.length > 0 || valid.length === 0) {
      return NextResponse.json(summary(errors));
    }

    if (mode === "preview") {
      return NextResponse.json(summary([]));
    }

    // Only real columns reach the write. companyName is the file's way of
    // naming the owner and is resolved to companyId above; passing it on made
    // Prisma reject the whole batch and the screen showed an English 500.
    const rows = valid.map((row) => {
      const { companyName: _companyName, ...rest } = row as Record<string, unknown>;
      return rest as { name: string; companyId: string };
    });

    const result = await prisma.supplier.createMany({ data: rows });

    return NextResponse.json(summary([], result.count));
  } catch (error) {
    console.error("Supplier import failed:", error);
    return NextResponse.json(
      {
        error: "تعذر استيراد الموردين. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.",
        code: "IMPORT_FAILED",
      },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
