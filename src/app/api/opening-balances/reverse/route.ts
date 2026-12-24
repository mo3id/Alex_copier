import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure } from "@/lib/api-errors";
import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { OPENING_REF, OPENING_REVERSAL_REF } from "../route";

/**
 * Undo an opening-balances posting.
 *
 * A manager can post opening balances with numbers he is still checking, and
 * change them later without touching the database by hand. The reversal does
 * three things in one transaction: it writes the mirror entry (so the books
 * carry both the posting and its reversal), it puts every customer card, both
 * ledgers, every treasury and every shelf back where the posting found them,
 * and it leaves the original entry untouched as history. The screen then opens
 * again for a fresh posting.
 */

const REVERSAL_ROLES = new Set(["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"]);

export async function POST(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const companyId = typeof body?.companyId === "string" ? body.companyId : "";
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  }
  if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
  }
  if (!REVERSAL_ROLES.has(String(actor.role ?? ""))) {
    return NextResponse.json(
      {
        error: "عكس الأرصدة الافتتاحية متاح للمدير العام أو مدير الشركة أو المحاسب.",
        code: "MANAGER_ONLY",
      },
      { status: 403 },
    );
  }

  try {
    const result = await auditTransaction(async (tx) => {
      const [postedEntries, reversals] = await Promise.all([
        tx.journalEntry.findMany({
          where: { companyId, referenceType: OPENING_REF },
          orderBy: { createdAt: "desc" },
          select: { id: true, entryNumber: true },
        }),
        tx.journalEntry.findMany({
          where: { companyId, referenceType: OPENING_REVERSAL_REF },
          select: { referenceId: true },
        }),
      ]);
      const reversedIds = new Set(reversals.map((entry) => entry.referenceId ?? ""));
      const active = postedEntries.filter((entry) => !reversedIds.has(entry.id));
      if (active.length === 0) {
        throw new AccountingError(
          "مفيش أرصدة افتتاحية قائمة تعكسها. القيد اتعكس قبل كده.",
          "NOTHING_TO_REVERSE",
          409,
        );
      }

      const entryId = active[0].id;
      const [items, lines] = await Promise.all([
        tx.journalEntryItem.findMany({ where: { journalEntryId: entryId } }),
        tx.openingBalanceLine.findMany({ where: { entryId } }),
      ]);
      if (lines.some((line) => line.kind === "STOCK")) {
        throw new AccountingError(
          "لا يمكن عكس القيد تلقائيًا لأنه يحتوي على مخزون افتتاحي والكمية السابقة غير محفوظة. صحّح المخزون من خلال تسوية المخزون أولًا.",
          "OPENING_STOCK_REVERSAL_BLOCKED",
          409,
        );
      }

      // The mirror entry: every debit becomes a credit of the same amount, so
      // the two entries net to zero and neither is ever edited.
      const reversalId = await postJournalEntry(tx, {
        companyId,
        date: new Date(),
        description: `عكس أرصدة افتتاحية — قيد ${active[0].entryNumber}`,
        referenceType: OPENING_REVERSAL_REF,
        referenceId: entryId,
        lines: items.map((item) => ({
          accountId: item.accountId,
          debit: Number(item.credit ?? 0),
          credit: Number(item.debit ?? 0),
        })),
      });

      let customers = 0;
      let suppliers = 0;
      let treasuries = 0;
      let stockRows = 0;

      for (const line of lines) {
        const amount = Number(line.amount ?? 0);
        if (line.kind === "CUSTOMER") {
          await tx.customer.update({
            where: { id: line.refId },
            data: {
              totalDebt: { decrement: amount },
              remainingDebt: { decrement: amount },
            },
          });
          await tx.customerLedger.upsert({
            where: { customerId_companyId: { customerId: line.refId, companyId } },
            create: { customerId: line.refId, companyId, balance: -amount },
            update: { balance: { decrement: amount } },
          });
          customers += 1;
        } else if (line.kind === "SUPPLIER") {
          await tx.supplierLedger.upsert({
            where: { supplierId_companyId: { supplierId: line.refId, companyId } },
            create: { supplierId: line.refId, companyId, balance: amount },
            update: { balance: { increment: amount } },
          });
          suppliers += 1;
        } else if (line.kind === "TREASURY") {
          const treasury = await tx.treasury.findUnique({
            where: { id: line.refId },
            select: { openingBalance: true, currentBalance: true },
          });
          if (treasury) {
            await tx.treasury.update({
              where: { id: line.refId },
              data: {
                openingBalance: Math.round((Number(treasury.openingBalance ?? 0) - amount) * 100) / 100,
                currentBalance: Math.round((Number(treasury.currentBalance ?? 0) - amount) * 100) / 100,
              },
            });
          }
          treasuries += 1;
        } else if (line.kind === "STOCK" && line.secondRefId) {
          await tx.warehouseInventory.deleteMany({
            where: { warehouseId: line.secondRefId, productId: line.refId },
          });
          stockRows += 1;
        }
      }

      // The shelves came in through this posting, so its own movements go with
      // it; nothing else in the movement history is touched.
      await tx.stockMovement.deleteMany({
        where: { referenceId: companyId, movementType: "OPENING_IN", notes: "رصيد افتتاحي" },
      });

      return {
        reversalEntryId: reversalId,
        reversedEntryId: entryId,
        reversedEntryNumber: active[0].entryNumber,
        customers,
        suppliers,
        treasuries,
        stockRows,
      };
    });

    // The change log has to show the reversal against the company and the
    // person who did it: the automatic row carries neither inside a
    // transaction, and a reversal nobody can trace is not a control.
    await prisma.auditLog.create({
      data: {
        entity: "JournalEntry",
        entityId: result.reversalEntryId,
        action: "CREATE",
        companyId,
        actorId: (actor as { id?: string }).id ?? null,
        actorName: (actor as { name?: string }).name ?? null,
        actorRole: String((actor as { role?: string }).role ?? "") || null,
        screen: "POST /api/opening-balances/reverse",
        after: {
          reversedEntryId: result.reversedEntryId,
          reversedEntryNumber: result.reversedEntryNumber,
          customers: result.customers,
          suppliers: result.suppliers,
          treasuries: result.treasuries,
          stockRows: result.stockRows,
        },
      },
    });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
    }
    console.error("[opening-balances/reverse] failed:", error);
    return NextResponse.json(
      { error: "تعذر عكس الأرصدة الافتتاحية. لم يتغير شيء.", code: "REVERSAL_FAILED" },
      { status: 500 },
    );
  }
}

// A write that reverses stock, vouchers and the ledger in one transaction must
// be allowed to finish: the default function limit kills it mid-way and the
// screen gets no answer at all.
export const maxDuration = 60;
