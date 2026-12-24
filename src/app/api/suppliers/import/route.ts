import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";
import { auditTransaction } from "@/lib/audit";

/**
 * The opening balance a supplier row carries: positive means the company owes
 * him. The ledger keeps the books' sign, where a payable is negative.
 */
function supplierOpeningOf(fields: Record<string, unknown>): number {
  const value = typeof fields.balance === "number" ? fields.balance : 0;
  return Math.round(Number(value || 0) * 100) / 100;
}

async function POST__raw(request: Request) {
  try {
    const user = await requireAction("suppliers", "import");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    if (typeof body?.csv !== "string" || body.csv.trim() === "") {
      // The parser already has the message that says what is wrong with an
      // empty file; this guard used to answer with the generic validation text.
      return NextResponse.json({ error: "الملف فارغ أو لا يحتوي على بيانات", code: "EMPTY_FILE" }, { status: 400 });
    }

    // "preview" checks the file and writes nothing; the dialog only offers the
    // commit once the client has seen how many rows would land.
    const mode = body?.mode === "commit" ? "commit" : "preview";
    const parsed = parseCsvRecords(body.csv, "suppliers");
    const total = parsed.records.length;
    let openingRows = 0;
    let openingTotal = 0;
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
        // What the file is worth, not only how many rows it has.
        withOpeningBalance: openingRows,
        openingTotal: Math.round(openingTotal * 100) / 100,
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

    for (const row of valid) {
      const opening = supplierOpeningOf(row as Record<string, unknown>);
      if (opening !== 0) {
        openingRows += 1;
        openingTotal += opening;
      }
    }

    if (mode === "preview") {
      return NextResponse.json(summary([]));
    }

    // Only real columns reach the write. companyName is the file's way of
    // naming the owner and is resolved to companyId above; passing it on made
    // Prisma reject the whole batch and the screen showed an English 500.
    const rows = valid.map((row) => {
      const { companyName: _companyName, ...rest } = row as Record<string, unknown>;
      return rest as { name: string; companyId: string; balance?: number };
    });

    // One row at a time: each supplier with a balance needs his own ledger row,
    // and createMany cannot hand back the ids to write them against.
    const created = await auditTransaction(async (tx) => {
      let count = 0;
      for (const row of rows) {
        const { balance: _balance, ...fields } = row;
        const opening = supplierOpeningOf(row as Record<string, unknown>);
        const supplier = await tx.supplier.create({
          data: fields as { name: string; companyId: string },
          select: { id: true, companyId: true },
        });
        await tx.supplierLedger.upsert({
          where: { supplierId_companyId: { supplierId: supplier.id, companyId: supplier.companyId } },
          create: { supplierId: supplier.id, companyId: supplier.companyId, balance: -opening },
          update: { balance: -opening },
        });
        count += 1;
      }
      return count;
    });

    return NextResponse.json(summary([], created));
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

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
