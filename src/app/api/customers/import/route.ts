import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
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
      return NextResponse.json(
        { error: authed ? "Forbidden" : "Unauthorized", code: authed ? "FORBIDDEN" : "UNAUTHORIZED" },
        { status: authed ? 403 : 401 }
      );
    }

    const body = await request.json();
    if (typeof body?.csv !== "string" || body.csv.trim() === "") {
      return NextResponse.json({ error: "Missing csv content" }, { status: 400 });
    }

    const parsed = parseCsvRecords(body.csv, "customers");
    if (parsed.errors.length > 0) {
      return NextResponse.json({ created: 0, errors: parsed.errors, warnings: parsed.warnings });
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
      return NextResponse.json({ created: 0, errors: resolveErrors, warnings: parsed.warnings });
    }

    const { valid, errors } = validateRecords("customers", parsed.records, { existingKeys });
    if (errors.length > 0 || valid.length === 0) {
      return NextResponse.json({ created: 0, errors, warnings: parsed.warnings });
    }

    // createMany cannot return ids, and each row may need a ledger per company,
    // so the rows are written one by one inside a transaction.
    const created = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const [index, data] of valid.entries()) {
        const { companyIds, cell } = links[index];
        const customer = await tx.customer.create({
          data: {
            ...(data as Prisma.CustomerUncheckedCreateInput),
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

    return NextResponse.json({ created, errors: [], warnings: parsed.warnings });
  } catch (error) {
    console.error("Customer import failed:", error);
    return NextResponse.json({ error: "Failed to import customers" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
