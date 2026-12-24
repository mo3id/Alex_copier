import { prisma } from "@/lib/prisma";
import { buildEngineerStatement } from "@/lib/engineer-statement";
import { settlementExpectedAmount, type SettlementParty } from "@/lib/settlements/amount-check";

/**
 * The figure the system computes for a settlement, read from the party's own
 * movements — never from another client-supplied number.
 *
 * A customer's figure is their remaining debt (negative there means credit). An
 * engineer's figure is the closing balance of their statement: the money in
 * their hands. With no party there is no figure and the caller records the save
 * as a settlement without a reconciliation figure.
 */
export async function resolveSettlementExpected(input: {
  direction: "ADDITION" | "SUBTRACTION";
  customerId?: string | null;
  engineerId?: string | null;
}): Promise<{ expected: number | null; party: SettlementParty }> {
  if (input.customerId) {
    const customer = await prisma.customer.findUnique({
      where: { id: input.customerId },
      select: { remainingDebt: true },
    });
    return {
      party: "CUSTOMER",
      expected: settlementExpectedAmount({
        direction: input.direction,
        party: "CUSTOMER",
        customerRemainingDebt: customer?.remainingDebt ?? 0,
      }),
    };
  }

  if (input.engineerId) {
    const statement = await buildEngineerStatement(input.engineerId);
    return {
      party: "ENGINEER",
      expected: settlementExpectedAmount({
        direction: input.direction,
        party: "ENGINEER",
        engineerCustodyBalance: statement?.closingBalance ?? 0,
      }),
    };
  }

  return { party: null, expected: null };
}
