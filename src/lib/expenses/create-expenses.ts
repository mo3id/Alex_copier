import { ensureDefaultTreasury, postTreasuryTransaction, validateTreasuryForCompany, type PrismaTx } from "@/lib/treasury";

/**
 * Creating expenses, in one place.
 *
 * The batch route commits this and the preview runs it inside a rolled-back
 * transaction, so the window that shows the treasury movement is showing the
 * movement the save will make — one voucher per line, out of the same box.
 */
export type ExpenseLineInput = {
  categoryId?: string | null;
  category: string;
  description: string;
  amount: number;
};

export type CreateExpensesInput = {
  companyId: string;
  items: ExpenseLineInput[];
  treasuryId?: string | null;
  investorId?: string | null;
  createdBy: string;
  clientRequestId?: string | null;
  overdraft?: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string; allowNegativeOverride?: boolean };
};

export async function createExpensesInTx(tx: PrismaTx, input: CreateExpensesInput) {
  const { companyId } = input;
  let treasuryId = await validateTreasuryForCompany(tx, input.treasuryId ?? null, companyId);
  if (!treasuryId) treasuryId = (await ensureDefaultTreasury(tx, companyId)).id;

  const rows: Awaited<ReturnType<PrismaTx["expense"]["create"]>>[] = [];
  for (const [lineIndex, item] of input.items.entries()) {
    const expense = await tx.expense.create({
      data: {
        companyId,
        clientRequestId: lineIndex === 0 ? (input.clientRequestId ?? null) : null,
        treasuryId,
        categoryId: item.categoryId ?? null,
        category: item.category,
        description: item.description,
        amount: item.amount,
        paidBy: input.createdBy,
      },
      include: {
        company: true,
        payer: { select: { id: true, name: true } },
        expenseCategory: { select: { id: true, name: true } },
        treasury: { select: { id: true, name: true, code: true } },
      },
    });
    await postTreasuryTransaction(tx, {
      companyId,
      treasuryId,
      direction: "OUT",
      voucherType: "PAYMENT",
      amount: item.amount,
      description: `مصروف (${item.category}): ${item.description}`,
      partyType: input.investorId ? "INVESTOR" : "EXPENSE",
      investorId: input.investorId ?? undefined,
      expenseCategoryId: item.categoryId ?? undefined,
      expenseId: expense.id,
      createdBy: input.createdBy,
      skipSideEffects: true,
      ...(input.overdraft ?? {}),
    });
    rows.push(expense);
  }
  return { treasuryId, rows };
}
