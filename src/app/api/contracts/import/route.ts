import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";
import { nextContractNumber } from "@/lib/contract-number";

/**
 * Bulk-creates contracts from a CSV in the shape the contracts page exports.
 *
 * A contract is named by its customer and its company, never by their ids: the
 * sheet an office keeps has names in it. A row without a contract number gets
 * the next one from the same sequence the screen uses, so an imported contract
 * cannot collide with a typed one.
 */
async function POST__raw(request: Request) {
  try {
    const user = await requireAction("contracts", "import");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    if (typeof body?.csv !== "string" || body.csv.trim() === "") {
      return NextResponse.json({ error: "الملف فارغ أو لا يحتوي على بيانات", code: "EMPTY_FILE" }, { status: 400 });
    }

    const mode = body?.mode === "commit" ? "commit" : "preview";
    const parsed = parseCsvRecords(body.csv, "contracts");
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

    const [customers, companies, existingContracts] = await Promise.all([
      prisma.customer.findMany({ where: { isActive: true }, select: { id: true, name: true, companyId: true } }),
      prisma.company.findMany({ select: { id: true, name: true, nameAr: true } }),
      prisma.contract.findMany({ select: { contractNumber: true } }),
    ]);

    const companyByName = new Map<string, string>();
    for (const company of companies) {
      companyByName.set(company.name.trim().toLowerCase(), company.id);
      if (company.nameAr) companyByName.set(company.nameAr.trim().toLowerCase(), company.id);
    }
    const existingKeys = new Set(existingContracts.map((contract) => contract.contractNumber.trim().toLowerCase()));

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
      const name = (record.customerName || "").trim();
      // A customer may exist in more than one company, so the company narrows
      // the match first; falling back to any customer with that name would
      // attach the contract to the wrong company's file.
      const matches = customers.filter((customer) => customer.name.trim() === name);
      const customer =
        matches.find((row) => row.companyId === companyId) ?? (matches.length === 1 ? matches[0] : undefined);
      if (!customer) {
        resolveErrors.push({
          row: Number(record.__row ?? 0),
          field: "customerName",
          message: matches.length > 1
            ? `العميل «${name}» موجود في أكتر من شركة — اكتب اسم الشركة الصح في نفس الصف`
            : `العميل غير موجود (${name}) — أضِفه من شاشة العملاء أولاً أو صحّح الاسم`,
        });
      }
      return { ...record, companyId: companyId ?? "", customerId: customer?.id ?? "" };
    });
    if (resolveErrors.length > 0) return NextResponse.json(summary(resolveErrors));

    const { valid, errors } = validateRecords("contracts", normalized, {
      existingKeys,
      passthroughKeys: ["companyId", "customerId"],
    });
    if (errors.length > 0 || valid.length === 0) return NextResponse.json(summary(errors));
    if (mode === "preview") return NextResponse.json(summary([]));

    const created = await auditTransaction(async (tx) => {
      let count = 0;
      for (const row of valid) {
        const {
          companyName: _companyName,
          customerName: _customerName,
          ...fields
        } = row as Record<string, unknown>;
        const startDate = fields.startDate instanceof Date ? fields.startDate : new Date(String(fields.startDate));
        const endDate = fields.endDate instanceof Date ? fields.endDate : new Date(String(fields.endDate));
        if (endDate.getTime() < startDate.getTime()) {
          throw new Error(`END_BEFORE_START:${String(fields.customerName ?? "")}`);
        }
        const contractNumber =
          typeof fields.contractNumber === "string" && fields.contractNumber.trim() !== ""
            ? fields.contractNumber.trim()
            : await nextContractNumber(tx as never, startDate);
        await tx.contract.create({
          data: {
            contractNumber,
            customerId: String(fields.customerId),
            companyId: String(fields.companyId),
            contractType: (fields.contractType === "RENTAL" ? "RENTAL" : "MAINTENANCE_ONLY") as "RENTAL" | "MAINTENANCE_ONLY",
            startDate,
            endDate,
            value: typeof fields.value === "number" ? fields.value : 0,
            billingCycle: String(fields.billingCycle) as never,
            paymentMethod: (fields.paymentMethod === "CREDIT" ? "CREDIT" : "CASH") as "CREDIT" | "CASH",
            notes: typeof fields.notes === "string" && fields.notes !== "" ? fields.notes : null,
          },
        });
        count += 1;
      }
      return count;
    });

    return NextResponse.json(summary([], created));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("END_BEFORE_START")) {
      return NextResponse.json(
        { error: "في صف تاريخ النهاية قبل تاريخ البداية. صحّح التواريخ وأعد الاستيراد — لم يتسجل أي صف.", code: "END_BEFORE_START" },
        { status: 400 },
      );
    }
    console.error("Contract import failed:", error);
    return NextResponse.json(
      { error: "تعذر استيراد العقود. راجع البيانات وحاول مرة أخرى، ولو تكرر الخطأ أبلغ الدعم.", code: "IMPORT_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
