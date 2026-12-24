import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";

/**
 * Bulk-creates investors from a CSV in the shape the investors page exports.
 *
 * The sheet an office keeps of its investors is a list of names with the money
 * each one put in and the monthly profit agreed with him, so all three are
 * importable. The company is named and resolved here, never an id.
 */
async function POST__raw(request: Request) {
  try {
    const user = await requireAction("investors", "import");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    if (typeof body?.csv !== "string" || body.csv.trim() === "") {
      return NextResponse.json({ error: "الملف فارغ أو لا يحتوي على بيانات", code: "EMPTY_FILE" }, { status: 400 });
    }

    const mode = body?.mode === "commit" ? "commit" : "preview";
    const parsed = parseCsvRecords(body.csv, "investors");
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
    if (parsed.errors.length > 0) return NextResponse.json(summary(parsed.errors));

    const [existingInvestors, companies] = await Promise.all([
      prisma.investor.findMany({ select: { name: true, companyId: true } }),
      prisma.company.findMany({ select: { id: true, name: true, nameAr: true } }),
    ]);
    const existingKeys = new Set(
      existingInvestors.map((investor) => `${investor.companyId ?? ""}|${investor.name.trim().toLowerCase()}`),
    );

    const companyByName = new Map<string, string>();
    for (const company of companies) {
      companyByName.set(company.name.trim().toLowerCase(), company.id);
      if (company.nameAr) companyByName.set(company.nameAr.trim().toLowerCase(), company.id);
    }

    const resolveErrors: ImportError[] = [];
    const normalized = parsed.records.map((record) => {
      const companyId = companyByName.get((record.companyName || "").trim().toLowerCase());
      if (!companyId) {
        resolveErrors.push({
          row: Number(record.__row ?? 0),
          field: "companyName",
          message: `الشركة غير موجودة (${record.companyName}) — يجب أن تطابق اسم شركة قائمة في النظام`,
        });
      }
      return { ...record, companyId: companyId ?? "" };
    });
    if (resolveErrors.length > 0) return NextResponse.json(summary(resolveErrors));

    const { valid, errors } = validateRecords("investors", normalized, {
      existingKeys,
      passthroughKeys: ["companyId"],
    });
    if (errors.length > 0 || valid.length === 0) return NextResponse.json(summary(errors));
    if (mode === "preview") return NextResponse.json(summary([]));

    const created = await auditTransaction(async (tx) => {
      let count = 0;
      for (const row of valid) {
        const { companyName: _companyName, ...fields } = row as Record<string, unknown>;
        await tx.investor.create({
          data: {
            name: String(fields.name),
            companyId: String(fields.companyId),
            phone: typeof fields.phone === "string" && fields.phone !== "" ? fields.phone : null,
            email: typeof fields.email === "string" && fields.email !== "" ? fields.email : null,
            investedAmount: typeof fields.investedAmount === "number" ? fields.investedAmount : 0,
            monthlyProfit: typeof fields.monthlyProfit === "number" ? fields.monthlyProfit : 0,
          },
        });
        count += 1;
      }
      return count;
    });

    return NextResponse.json(summary([], created));
  } catch (error) {
    console.error("Investor import failed:", error);
    return NextResponse.json(
      { error: "تعذر استيراد المستثمرين. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.", code: "IMPORT_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
