import { addMonths, startOfMonth } from "date-fns";

export interface CalculatedLoanInstallment {
  installmentNo: number;
  amount: number;
  dueDate: Date;
  status: "PENDING_PAY";
}

/**
 * Generates a balanced monthly installment schedule where any rounding
 * remainder is absorbed by the final installment so the sum equals totalAmount.
 */
export function calculateInstallments(
  totalAmount: number,
  installmentCount: number,
  startDate: Date,
): CalculatedLoanInstallment[] {
  const baseMonthly = Math.floor((totalAmount / installmentCount) * 100) / 100;
  let remaining = totalAmount;

  const installmentData: CalculatedLoanInstallment[] = [];
  const start = startOfMonth(new Date(startDate));

  for (let i = 1; i <= installmentCount; i++) {
    const isLast = i === installmentCount;
    const amount = isLast ? Math.round(remaining * 100) / 100 : baseMonthly;
    remaining -= amount;

    installmentData.push({
      installmentNo: i,
      amount,
      dueDate: addMonths(start, i - 1),
      status: "PENDING_PAY",
    });
  }

  return installmentData;
}
