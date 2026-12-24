import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { formatNumberAr } from "@/lib/format-number";
import { previewInRollback } from "@/lib/preview";
import { createSettlementInTx } from "@/lib/settlements/create-settlement";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { AccountingError } from "@/lib/accounting/journal";
import { TreasuryError } from "@/lib/treasury";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";
import { crossCompanyResponse } from "@/lib/company-guard";

/**
 * What a settlement will change, before it is saved.
 *
 * The screen sends the body it would save; this runs the same createSettlementInTx
 * inside a rolled-back transaction and reports the treasury balance, the
 * customer's balance and the entry it posted.
 */
function money(value: number | null | undefined): number {
  return Math.round(Number(value ?? 0) * 100) / 100;
}

async function POST__raw(request: Request) {
  const actor = await requireAction("settlements", "add");
  if (!actor) return authFailure(await requireAuth());

  try {
    const body = await request.json();    const denied = crossCompanyResponse(actor, typeof body.companyId === "string" ? body.companyId : null);
    if (denied) return denied;

    const amount = Number(body.amount);
    const direction = body.direction === "SUBTRACTION" ? "SUBTRACTION" : "ADDITION";

    const preview = await previewInRollback<ImpactPreview>(async (tx) => {
      const treasuryBefore = body.treasuryId
        ? await tx.treasury.findUnique({
            where: { id: body.treasuryId },
            select: { id: true, name: true, currentBalance: true },
          })
        : await tx.treasury.findFirst({
            where: { companyId: body.companyId, isDefault: true },
            select: { id: true, name: true, currentBalance: true },
          });
      const customerBefore = body.customerId
        ? await tx.customer.findUnique({ where: { id: body.customerId }, select: { name: true, remainingDebt: true } })
        : null;

      const created = await createSettlementInTx(tx, {
        companyId: body.companyId,
        clientRequestId: null,
        customerId: body.customerId || null,
        engineerId: body.engineerId || null,
        amount,
        paymentMethod: body.paymentMethod === "CREDIT" ? "CREDIT" : "CASH",
        reason: String(body.reason ?? ""),
        direction,
        collectedBy: typeof body.collectedBy === "string" && body.collectedBy ? body.collectedBy : actor.id,
        verifiedBy: actor.id,
        treasuryId: typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null,
        settlementDate: body.settlementDate ? String(body.settlementDate) : null,
        overdraft: readOverdraftConfirmation(body),
      });

      const treasuryAfter = treasuryBefore
        ? await tx.treasury.findUnique({
            where: { id: treasuryBefore.id },
            select: { currentBalance: true },
          })
        : null;
      const customerAfter = body.customerId
        ? await tx.customer.findUnique({ where: { id: body.customerId }, select: { remainingDebt: true } })
        : null;
      const entry = await tx.journalEntry.findFirst({
        where: { referenceId: created.id, referenceType: "SETTLEMENT" },
        select: {
          entryNumber: true,
          items: { select: { debit: true, credit: true, account: { select: { name: true } } } },
        },
      });

      const effects = [
        {
          label: `خزنة ${treasuryBefore?.name ?? ""}`,
          before: money(treasuryBefore?.currentBalance),
          after: money(treasuryAfter?.currentBalance),
        },
      ];
      if (customerAfter) {
        effects.push({
          label: "رصيد العميل (المديونية)",
          before: money(customerBefore?.remainingDebt),
          after: money(customerAfter.remainingDebt),
        });
      }

      const warnings: string[] = [];
      if (money(treasuryAfter?.currentBalance) < 0) {
        warnings.push(`رصيد الخزينة بعد التسوية ${formatNumberAr(money(treasuryAfter?.currentBalance))} ج.م — هيبقى سالب.`);
      }

      return {
        kind: `تسوية نقدية — ${direction === "SUBTRACTION" ? "خصم" : "إضافة"}`,
        reference: created.settlementNumber ?? null,
        party: customerBefore?.name ? { label: "العميل", name: customerBefore.name } : null,
        amounts: [
          { label: "المبلغ", value: money(amount), emphasis: true },
          { label: "الخزينة بعد التسوية", value: money(treasuryAfter?.currentBalance) },
        ],
        effects,
        journal: entry
          ? {
              label: `قيد يومية جديد — ${entry.entryNumber}`,
              total: money(amount),
              lines: entry.items.map((item) => ({
                account: item.account?.name ?? "",
                debit: money(item.debit),
                credit: money(item.credit),
              })),
            }
          : null,
        warnings,
      } as ImpactPreview;
    });

    return NextResponse.json(preview);
  } catch (error) {
    if (error instanceof TreasuryError || error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export const POST = withApiErrors(POST__raw);
