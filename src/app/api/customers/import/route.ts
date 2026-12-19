import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";
import type { Prisma } from "@/generated/prisma/client";

/** One cell may name several companies: "شركة جملة آلات، شركة القطاعي". */
function splitCompanyNames(cell: string): string[] {
  return cell
    .split(/[،,]/)
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

async function POST__raw(request: Request) {
  try {
    const user = await requireAction("customers", "import");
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
    const parsed = parseCsvRecords(body.csv, "customers");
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

    const [existing, companies] = await Promise.all([
      prisma.customer.findMany({ select: { name: true, phone: true } }),
      prisma.company.findMany({ select: { id: true, name: true, nameAr: true } }),
    ]);
    const existingKeys = new Set(
      existing.map((c) => `${c.name.trim().toLowerCase()}|${(c.phone || "").replace(/\s/g, "")}`)
    );

    const companyByName = new Map<string, string>();
    for (const company of companies) {
      companyByName.set(company.name.trim().toLowerCase(), company.id);
      if (company.nameAr) companyByName.set(company.nameAr.trim().toLowerCase(), company.id);
    }

    // A customer belongs to every company named in the file, so the row shows
    // up under each of those company tabs instead of landing with no link.
    const resolveErrors: ImportError[] = [];
    const links = parsed.records.map((record) => {
      const cell = (record.companyNames || "").trim();
      const companyIds: string[] = [];
      const missing: string[] = [];
      for (const name of splitCompanyNames(cell)) {
        const id = companyByName.get(name.toLowerCase());
        if (id) {
          if (!companyIds.includes(id)) companyIds.push(id);
        } else {
          missing.push(name);
        }
      }
      if (missing.length > 0) {
        resolveErrors.push({
          row: Number(record.__row ?? 0),
          field: "companyNames",
          message: `الشركة غير موجودة (${missing.join("، ")}) — يجب أن تطابق اسم شركة قائمة في النظام`,
        });
      }
      return { companyIds, cell };
    });
    if (resolveErrors.length > 0) {
      return NextResponse.json(summary(resolveErrors));
    }

    const { valid, errors } = validateRecords("customers", parsed.records, { existingKeys });
    if (errors.length > 0 || valid.length === 0) {
      return NextResponse.json(summary(errors));
    }
    if (mode === "preview") {
      return NextResponse.json(summary([]));
    }

    // createMany cannot return ids, and each row may need a ledger per company,
    // so the rows are written one by one inside a transaction.
    const created = await auditTransaction(async (tx) => {
      let count = 0;
      for (const [index, data] of valid.entries()) {
        const { companyIds, cell } = links[index];
        // companyNames is an import-only column: it resolves to ledger rows and
        // is not a field on the customer itself.
        const { companyNames: _companyNames, ...fields } = data as Record<string, unknown>;
        const customer = await tx.customer.create({
          data: {
            ...(fields as Prisma.CustomerUncheckedCreateInput),
            companyId: companyIds[0] ?? null,
            companyName: cell || null,
          },
          select: { id: true },
        });
        if (companyIds.length > 0) {
          await tx.customerLedger.createMany({
            data: companyIds.map((companyId) => ({ customerId: customer.id, companyId, balance: 0 })),
            skipDuplicates: true,
          });
        }
        count += 1;
      }
      return count;
    });

    return NextResponse.json(summary([], created));
  } catch (error) {
    console.error("Customer import failed:", error);
    return NextResponse.json(
      { error: "تعذر استيراد العملاء. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.", code: "IMPORT_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
