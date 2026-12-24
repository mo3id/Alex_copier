import { withApiErrors, authFailure } from "@/lib/api-errors";
import { formatNumberAr } from "@/lib/format-number";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { parseCsvRecords, validateRecords, type ImportError } from "@/lib/import-schemas";
import { MIN_PHONE_KEY_LENGTH, phoneKey } from "@/lib/phone-duplicate";
import type { Prisma } from "@/generated/prisma/client";

/**
 * The opening balance a row carries: «المديونية المتبقية» when the file has it,
 * otherwise «إجمالي المديونية». Negative means the customer is in credit.
 */
function customerOpeningOf(fields: Record<string, unknown>): number {
  const remaining = fields.remainingDebt;
  const totalDebt = fields.totalDebt;
  const value =
    typeof remaining === "number" ? remaining : typeof totalDebt === "number" ? totalDebt : 0;
  return Math.round(Number(value || 0) * 100) / 100;
}

/** One cell may name several companies: "شركة جملة آلات، شركة القطاعي". */
function splitCompanyNames(cell: string): string[] {
  return cell
    .split(/[،,]/)
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

/** A customer the file would duplicate, and what the row wants to do about it. */
export interface CustomerImportConflict {
  row: number;
  name: string;
  phone: string;
  match: "phone" | "name";
  existingId: string;
  existingName: string;
  existingPhone: string | null;
  /** What the existing card says today, so «تحديث» cannot hide money. */
  existingBalance: number;
  /** The balance the file carries for this row. */
  openingBalance: number;
}

type Resolution = "update" | "skip";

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
    // Filled once the rows are validated: how many rows carry an opening
    // balance and what they add up to.
    let openingRows = 0;
    let openingTotal = 0;
    let conflictOpeningTotal = 0;
    let skipped = 0;
    let updated = 0;
    let conflicts: CustomerImportConflict[] = [];
    let moneyKept: string[] = [];
    const summary = (errors: ImportError[], created = 0) => {
      const rejectedRows = new Set(errors.filter((error) => error.row > 0).map((error) => error.row));
      return {
        created,
        updated,
        skipped,
        errors,
        warnings: parsed.warnings,
        total,
        ready: Math.max(0, total - rejectedRows.size - skipped),
        rejected: rejectedRows.size,
        preview: mode === "preview",
        // The screen has to say how much money the file carries, not only how
        // many rows it has: «X صف · منهم Y برصيد افتتاحي · إجمالي Z».
        // `openingTotal` counts only the rows that will actually land, so the
        // figure the dialog shows is the figure the ledgers receive.
        withOpeningBalance: openingRows,
        openingTotal: Math.round(openingTotal * 100) / 100,
        conflictOpeningTotal: Math.round(conflictOpeningTotal * 100) / 100,
        conflicts,
        moneyKept,
      };
    };

    if (parsed.errors.length > 0) {
      return NextResponse.json(summary(parsed.errors));
    }

    const [existing, companies] = await Promise.all([
      prisma.customer.findMany({
        where: { isActive: true },
        select: { id: true, name: true, phone: true, remainingDebt: true, totalDebt: true },
      }),
      prisma.company.findMany({ select: { id: true, name: true, nameAr: true } }),
    ]);

    // One number, one customer. The phone is what the office actually uses to
    // know a person, so a row whose phone already belongs to a customer is the
    // same customer — importing it again used to create a second account and
    // split his debt across both. The name is the weaker signal, checked only
    // when no phone matched.
    const byPhone = new Map<string, (typeof existing)[number]>();
    const byName = new Map<string, (typeof existing)[number]>();
    for (const customer of existing) {
      const key = phoneKey(customer.phone);
      if (key.length >= MIN_PHONE_KEY_LENGTH && !byPhone.has(key)) byPhone.set(key, customer);
      const nameKey = customer.name.trim().toLowerCase();
      if (nameKey && !byName.has(nameKey)) byName.set(nameKey, customer);
    }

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

    const { valid, errors } = validateRecords("customers", parsed.records, { keepRow: true });
    // The row number is the only thing that ties a validated row back to the
    // company cell it came from, and invalid rows are dropped, so the link is
    // looked up by that number instead of by position.
    const linkByRow = new Map<number, { companyIds: string[]; cell: string }>();
    parsed.records.forEach((record, index) => {
      linkByRow.set(Number(record.__row ?? index + 1), links[index]);
    });

    // A balance with no company never reaches a ledger: the customer card gets
    // the figure and no company's books ever hear about it, which is how a file
    // that promised 850 landed 750. The row is refused and named, so the
    // preview total is the total that actually posts.
    const openingErrors: ImportError[] = [];
    const rowsWithMoney = valid.filter((row) => customerOpeningOf(row as Record<string, unknown>) !== 0);
    const kept = valid.filter((row) => {
      const opening = customerOpeningOf(row as Record<string, unknown>);
      if (opening === 0) return true;
      const companyIds = linkByRow.get(Number(row.__row ?? 0))?.companyIds ?? [];
      if (companyIds.length > 0) return true;
      openingErrors.push({
        row: Number(row.__row ?? 0),
        field: "companyNames",
        message: `الصف فيه رصيد افتتاحي ${formatNumberAr(opening)} ج.م. ومفيش شركة — الرصيد مش هيوصل لدفتر أي شركة. اكتب اسم الشركة، أو صفّر الرصيد واستيرد العميل وبعدها سجّل رصيده من شاشة الأرصدة الافتتاحية.`,
      });
      return false;
    });
    // Rows the file repeats from the database: offered as update-or-skip, never
    // silently created as a second customer.
    const conflictRows = new Map<number, CustomerImportConflict>();
    for (const row of kept) {
      const rowNumber = Number(row.__row ?? 0);
      const name = typeof row.name === "string" ? row.name : "";
      const phone = typeof row.phone === "string" ? row.phone : "";
      const key = phoneKey(phone);
      const match = (key.length >= MIN_PHONE_KEY_LENGTH ? byPhone.get(key) : undefined) ?? byName.get(name.trim().toLowerCase());
      if (!match) continue;
      const byPhoneMatch = key.length >= MIN_PHONE_KEY_LENGTH && byPhone.get(key)?.id === match.id;
      conflictRows.set(rowNumber, {
        row: rowNumber,
        name,
        phone,
        match: byPhoneMatch ? "phone" : "name",
        existingId: match.id,
        existingName: match.name,
        existingPhone: match.phone,
        existingBalance: Math.round(Number(match.remainingDebt ?? match.totalDebt ?? 0) * 100) / 100,
        openingBalance: customerOpeningOf(row as Record<string, unknown>),
      });
    }
    conflicts = [...conflictRows.values()].sort((a, b) => a.row - b.row);

    // The amounts that land without another decision, and the amounts waiting
    // on the update-or-skip choice.
    for (const row of kept) {
      const opening = customerOpeningOf(row as Record<string, unknown>);
      if (opening === 0) continue;
      if (conflictRows.has(Number(row.__row ?? 0))) {
        conflictOpeningTotal += opening;
      } else {
        openingRows += 1;
        openingTotal += opening;
      }
    }

    // A rejected row still gets a preview the accountant can read: the money
    // that lands and the money that does not, side by side.
    if (errors.length > 0 || openingErrors.length > 0 || kept.length === 0) {
      return NextResponse.json(summary([...errors, ...openingErrors]));
    }

    const rawResolutions = (body?.resolutions ?? {}) as Record<string, unknown>;
    const resolutions = new Map<number, Resolution>();
    for (const [rowKey, value] of Object.entries(rawResolutions)) {
      if (value !== "update" && value !== "skip") continue;
      resolutions.set(Number(rowKey), value);
    }
    const unresolved = conflicts.filter((conflict) => !resolutions.has(conflict.row));

    if (mode === "preview") {
      return NextResponse.json(summary([]));
    }

    if (unresolved.length > 0) {
      return NextResponse.json(
        {
          ...summary([]),
          error: `في ${unresolved.length} عميل موجود بالفعل في النظام. اختار لكل واحد: تحديث بياناته، أو تجاهل الصف — قبل الاستيراد.`,
          code: "CONFLICT_UNRESOLVED",
        },
        { status: 409 },
      );
    }

    // createMany cannot return ids, and each row may need a ledger per company,
    // so the rows are written one by one inside a transaction.
    const created = await auditTransaction(async (tx) => {
      let count = 0;
      for (const data of kept) {
        const rowNumber = Number(data.__row ?? 0);
        const { companyIds, cell } = linkByRow.get(rowNumber) ?? { companyIds: [], cell: "" };
        // companyNames is an import-only column: it resolves to ledger rows and
        // is not a field on the customer itself.
        const { companyNames: _companyNames, __row: _row, ...fields } = data as Record<string, unknown>;
        // The balance the file carries is the customer's opening balance: it
        // lands on his card and on his ledger row, exactly as if it had been
        // typed on the opening-balances screen. Importing the name without it
        // was the silent half of this feature.
        const opening = customerOpeningOf(fields);
        const conflict = conflictRows.get(rowNumber);

        if (conflict) {
          if (resolutions.get(rowNumber) === "skip") {
            skipped += 1;
            continue;
          }
          // Update: the details come from the file, the money stays where it
          // is unless the card has never carried a balance. Overwriting a
          // customer's balance from an import file would rewrite his account.
          const moneyUntouched = Math.abs(conflict.existingBalance) > 0.005 || opening === 0;
          await tx.customer.update({
            where: { id: conflict.existingId },
            data: {
              ...(fields as Prisma.CustomerUncheckedUpdateInput),
              companyId: companyIds[0] ?? undefined,
              companyName: cell || undefined,
              ...(moneyUntouched ? {} : { totalDebt: opening, remainingDebt: opening }),
            },
          });
          if (!moneyUntouched && companyIds.length > 0) {
            await tx.customerLedger.createMany({
              data: companyIds.map((companyId) => ({ customerId: conflict.existingId, companyId, balance: opening })),
              skipDuplicates: true,
            });
          }
          if (moneyUntouched && opening !== 0) {
            moneyKept.push(
              `صف ${rowNumber}: «${conflict.existingName}» رصيده الحالي ${formatNumberAr(conflict.existingBalance)} ج.م. — اتحدّثت بياناته ورصيده زي ما هو، والرصيد اللي في الملف (${formatNumberAr(opening)}) ماتسجلش.`,
            );
          }
          updated += 1;
          continue;
        }

        const customer = await tx.customer.create({
          data: {
            ...(fields as Prisma.CustomerUncheckedCreateInput),
            totalDebt: opening,
            remainingDebt: opening,
            companyId: companyIds[0] ?? null,
            companyName: cell || null,
          },
          select: { id: true },
        });
        if (companyIds.length > 0) {
          await tx.customerLedger.createMany({
            data: companyIds.map((companyId) => ({ customerId: customer.id, companyId, balance: opening })),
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

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
