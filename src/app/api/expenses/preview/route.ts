import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { formatNumberAr } from "@/lib/format-number";
import { previewInRollback } from "@/lib/preview";
import { prisma } from "@/lib/prisma";
import { createExpensesInTx, type ExpenseLineInput } from "@/lib/expenses/create-expenses";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { TreasuryError } from "@/lib/treasury";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";
import { crossCompanyResponse } from "@/lib/company-guard";

/**
 * What these expenses will change, before they are saved.
 *
 * Same body the batch route takes, same createExpensesInTx, inside a transaction
 * that is rolled back: the treasury balance, one line per expense, and the
 * voucher entries the save will post.
 */
function money(value: number | null | undefined): number {
  return Math.round(Number(value ?? 0) * 100) / 100;
}

async function POST__raw(request: Request) {
  const actor = await requireAction("finance", "add");
  if (!actor) return authFailure(await requireAuth());

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const companyId = typeof body.companyId === "string" ? body.companyId : "";    const denied = crossCompanyResponse(actor, companyId);
    if (denied) return denied;

    const items = (Array.isArray(body.items) ? body.items : []) as ExpenseLineInput[];

    // A treasury that cannot cover the expense must not stop the preview: the
    // reader was left with a closed confirm button and a sentence saying the
    // effect could not be shown. When the treasury allows an overdraft the
    // effect is shown with the balance it lands on, and the save itself asks for
    // the reason. When it does not allow one, the answer says so and says what
    // to do instead of leaving a dead button.
    const requestedTreasuryId = typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null;
    const fundsTreasury = requestedTreasuryId
      ? await prisma.treasury.findUnique({
          where: { id: requestedTreasuryId },
          select: { name: true, currentBalance: true, allowNegative: true },
        })
      : await prisma.treasury.findFirst({
          where: { companyId, isDefault: true },
          select: { name: true, currentBalance: true, allowNegative: true },
        });
    const requestedTotal = money(
      items.reduce((sum, item) => sum + Number((item as { amount?: unknown }).amount ?? 0), 0),
    );
    const shortOfFunds =
      Boolean(fundsTreasury) && requestedTotal > 0 && money(fundsTreasury?.currentBalance) < requestedTotal;
    if (shortOfFunds && fundsTreasury && !fundsTreasury.allowNegative) {
      return NextResponse.json(
        {
          error: `رصيد «${fundsTreasury.name}» ${formatNumberAr(money(fundsTreasury.currentBalance))} ج.م والمصروف ${formatNumberAr(requestedTotal)} ج.م. الخزينة دي مش مسموح لها بالسحب على المكشوف، فالحفظ هيترفض. اختار خزينة رصيدها يكفي، أو اطلب من المدير العام تفعيل «السماح بالرصيد السالب» من شاشة الخزائن.`,
          code: "TREASURY_OVERDRAFT_NOT_ALLOWED",
        },
        { status: 409 },
      );
    }

    const preview = await previewInRollback<ImpactPreview>(async (tx) => {
      const treasuryBefore = requestedTreasuryId
        ? await tx.treasury.findUnique({
            where: { id: requestedTreasuryId },
            select: { id: true, name: true, currentBalance: true, allowNegative: true },
          })
        : await tx.treasury.findFirst({
            where: { companyId, isDefault: true },
            select: { id: true, name: true, currentBalance: true, allowNegative: true },
          });

      const result = await createExpensesInTx(tx, {
        companyId,
        items,
        treasuryId: requestedTreasuryId,
        investorId: typeof body.investorId === "string" && body.investorId ? body.investorId : null,
        createdBy: actor.id,
        clientRequestId: null,
        overdraft: shortOfFunds
          ? { confirmInsufficientBalance: true, insufficientBalanceReason: "معاينة أثر الصرف قبل الحفظ" }
          : readOverdraftConfirmation(body),
      });

      const treasuryAfter = treasuryBefore
        ? await tx.treasury.findUnique({ where: { id: treasuryBefore.id }, select: { currentBalance: true } })
        : null;
      const total = result.rows.reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
      const entries = await tx.journalEntry.findMany({
        where: { referenceId: { in: result.rows.map((row) => row.id) } },
        select: {
          entryNumber: true,
          items: { select: { debit: true, credit: true, account: { select: { name: true } } } },
        },
      });

      const warnings: string[] = [];
      if (shortOfFunds && fundsTreasury) {
        warnings.push(
          `رصيد «${fundsTreasury.name}» ${formatNumberAr(money(fundsTreasury.currentBalance))} ج.م والمصروف ${formatNumberAr(requestedTotal)} ج.م. لو كمّلت، رصيد الخزينة هيبقى ${formatNumberAr(money(treasuryAfter?.currentBalance))} ج.م، وهنسألك عن سبب الصرف على المكشوف قبل الحفظ.`,
        );
      } else if (money(treasuryAfter?.currentBalance) < 0) {
        warnings.push(
          `رصيد الخزينة بعد المصروف ${formatNumberAr(money(treasuryAfter?.currentBalance))} ج.م — هيبقى سالب.`,
        );
      }

      return {
        kind: items.length > 1 ? `مصروفات (${items.length} سطور)` : "مصروف",
        reference: null,
        party: treasuryBefore?.name ? { label: "الخزينة", name: treasuryBefore.name } : null,
        amounts: [
          { label: "إجمالي المصروف", value: money(total), emphasis: true },
          { label: "الخزينة بعد المصروف", value: money(treasuryAfter?.currentBalance) },
        ],
        effects: [
          {
            label: `خزنة ${treasuryBefore?.name ?? ""}`,
            before: money(treasuryBefore?.currentBalance),
            after: money(treasuryAfter?.currentBalance),
          },
          ...result.rows.map((row) => ({
            label: `مصروف: ${row.description} (${row.category})`,
            note: `${formatNumberAr(money(row.amount))} ج.م — سند صرف جديد`,
          })),
        ],
        journal:
          entries.length > 0
            ? {
                label:
                  entries.length === 1
                    ? `قيد يومية جديد — ${entries[0].entryNumber}`
                    : `${entries.length} قيود يومية جديدة`,
                total: money(total),
                lines: entries.flatMap((entry) =>
                  entry.items.map((item) => ({
                    account: item.account?.name ?? "",
                    debit: money(item.debit),
                    credit: money(item.credit),
                  })),
                ),
              }
            : null,
        warnings,
      } as ImpactPreview;
    });

    return NextResponse.json(preview);
  } catch (error) {
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    throw error;
  }
}

export const POST = withApiErrors(POST__raw);
