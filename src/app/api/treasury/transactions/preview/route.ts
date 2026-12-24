import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, resolveTreasuryTargetCompany } from "@/lib/company-scope";
import { formatNumberAr } from "@/lib/format-number";
import { previewInRollback } from "@/lib/preview";
import {
  TreasuryError,
  postTreasuryTransaction,
  postTreasuryTransfer,
  voucherEffectCompanyId,
} from "@/lib/treasury";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What a treasury voucher will change, before it is posted.
 *
 * The screen sends the same body it would save. This route runs the same service
 * the save runs — inside a transaction that is rolled back — and reports the
 * voucher's own balanceAfter, the party's balance, and the journal entry the
 * posting wrote. Nothing here recalculates money on its own, so the preview and
 * the save cannot disagree.
 */
const VOUCHER_LABELS: Record<string, string> = {
  RECEIPT: "سند استلام نقدية",
  PAYMENT: "سند صرف نقدية",
  TRANSFER: "تحويل بين خزنتين",
};

const PARTY_LABELS: Record<string, string> = {
  CUSTOMER: "العميل",
  SUPPLIER: "المورد",
  EMPLOYEE: "الموظف",
  INVESTOR: "المستثمر",
  EXPENSE: "بند المصروف",
  OTHER: "الجهة",
};

function money(value: number | null | undefined): number {
  return Math.round(Number(value ?? 0) * 100) / 100;
}

async function POST__raw(request: Request) {
  const treasuryActor = await requireAction("treasury", "add");
  const receiptActor = treasuryActor ? null : await requireAction("cashReceipt", "add");
  const paymentActor = treasuryActor || receiptActor ? null : requireAction("cashPayment", "add");
  const actor = treasuryActor ?? receiptActor ?? (paymentActor ? await paymentActor : null);
  if (!actor) return authFailure(await requireAuth());

  try {
    const body = await request.json();
    const companyId = resolveTreasuryTargetCompany(
      actor,
      typeof body.companyId === "string" ? body.companyId : null,
    );
    if (!companyId) {
      return NextResponse.json({ error: "يجب تحديد الشركة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActInTreasuryCompany(actor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }

    const voucherType = String(body.voucherType ?? "");
    const amount = Number(body.amount);
    const description = typeof body.description === "string" ? body.description : "";
    const transactionDate = body.transactionDate ? new Date(body.transactionDate) : new Date();

    if (voucherType === "TRANSFER") {
      const preview = await previewInRollback<ImpactPreview>(async (tx) => {
        const before = await tx.treasury.findMany({
          where: { id: { in: [body.fromTreasuryId, body.toTreasuryId].filter(Boolean) } },
          select: { id: true, name: true, currentBalance: true },
        });
        const result = await postTreasuryTransfer(tx, {
          companyId,
          fromTreasuryId: body.fromTreasuryId,
          toTreasuryId: body.toTreasuryId,
          amount,
          transactionDate,
          description,
          createdBy: actor.id,
          allowNegativeOverride: Boolean(body.allowNegativeOverride),
          confirmInsufficientBalance: body.confirmInsufficientBalance === true,
          insufficientBalanceReason:
            typeof body.insufficientBalanceReason === "string" ? body.insufficientBalanceReason : undefined,
        });
        const byId = new Map(before.map((row) => [row.id, row]));
        const legs = [result.outTx, result.inTx];
        const effects = legs.map((leg) => {
          const row = byId.get(leg.treasuryId);
          return {
            label: `خزنة ${row?.name ?? ""}`,
            before: money(row?.currentBalance),
            after: money(leg.balanceAfter as number | null),
          };
        });
        const warnings = effects
          .filter((line) => typeof line.after === "number" && line.after < 0)
          .map((line) => `${line.label} هتبقى سالبة بعد التحويل (${formatNumberAr(line.after)} ج.م).`);
        return {
          kind: VOUCHER_LABELS.TRANSFER,
          reference: null,
          party: null,
          amounts: [{ label: "المبلغ المحوّل", value: money(amount), emphasis: true }],
          effects,
          journal: null,
          warnings,
        };
      });
      return NextResponse.json(preview);
    }

    const partyType = String(body.partyType ?? "OTHER");
    const partyId = body.customerId || body.supplierId || body.employeeId || body.investorId || null;

    const preview = await previewInRollback<ImpactPreview>(async (tx) => {
      const treasury = await tx.treasury.findUnique({
        where: { id: body.treasuryId },
        select: { id: true, name: true, currentBalance: true },
      });
      const partyBefore = partyId
        ? partyType === "CUSTOMER"
          ? await tx.customer.findUnique({ where: { id: partyId }, select: { name: true, remainingDebt: true } })
          : partyType === "SUPPLIER"
            ? await tx.supplier.findUnique({ where: { id: partyId }, select: { name: true } })
            : null
        : null;

      const voucher = await postTreasuryTransaction(tx, {
        companyId,
        treasuryId: body.treasuryId,
        direction: voucherType === "RECEIPT" ? "IN" : "OUT",
        voucherType: voucherType as never,
        status: body.status === "PENDING" ? "PENDING" : "POSTED",
        amount,
        transactionDate,
        description,
        partyType: partyType as never,
        customerId: body.customerId ?? undefined,
        supplierId: body.supplierId ?? undefined,
        employeeId: body.employeeId ?? undefined,
        investorId: body.investorId ?? undefined,
        expenseCategoryId: body.expenseCategoryId ?? undefined,
        purchaseOrderId: body.purchaseOrderId ?? undefined,
        createdBy: actor.id,
        allowNegativeOverride: Boolean(body.allowNegativeOverride),
        confirmInsufficientBalance: body.confirmInsufficientBalance === true,
        insufficientBalanceReason:
          typeof body.insufficientBalanceReason === "string" ? body.insufficientBalanceReason : undefined,
      });

      const partyAfter =
        partyType === "CUSTOMER" && partyId
          ? await tx.customer.findUnique({ where: { id: partyId }, select: { remainingDebt: true } })
          : null;

      // The entry the posting wrote, read from the same transaction.
      const entry = await tx.journalEntry.findFirst({
        where: { referenceId: voucher.id },
        select: {
          entryNumber: true,
          items: { select: { debit: true, credit: true, account: { select: { name: true } } } },
        },
      });

      const effectCompanyId = voucherEffectCompanyId(voucher as never);
      const effects = [
        {
          label: `خزنة ${treasury?.name ?? ""}`,
          before: money(treasury?.currentBalance),
          after: money(voucher.balanceAfter as number | null),
        },
      ];
      if (partyType === "CUSTOMER" && partyAfter) {
        effects.push({
          label: "رصيد العميل (المديونية)",
          before: money(
            partyBefore && "remainingDebt" in partyBefore
              ? (partyBefore.remainingDebt as number | null)
              : null,
          ),
          after: money(partyAfter.remainingDebt),
        });
      }

      const warnings: string[] = [];
      const afterBalance = money(voucher.balanceAfter as number | null);
      if (afterBalance < 0) {
        warnings.push(`رصيد الخزينة بعد العملية ${formatNumberAr(afterBalance)} ج.م — هيبقى سالب.`);
      }

      return {
        kind: VOUCHER_LABELS[voucherType] ?? "سند خزينة",
        reference: voucher.voucherNumber ?? null,
        party:
          partyBefore && "name" in partyBefore && partyBefore.name
            ? { label: PARTY_LABELS[partyType] ?? "الجهة", name: partyBefore.name }
            : null,
        amounts: [
          { label: "المبلغ", value: money(amount), emphasis: true },
          { label: "الخزينة بعد العملية", value: afterBalance },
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
        companyId: effectCompanyId,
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
