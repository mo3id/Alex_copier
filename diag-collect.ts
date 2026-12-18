import { prisma } from "@/lib/prisma";
import { distributeCustomerPaymentToOrders, postTreasuryTransaction } from "@/lib/treasury";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";

const CUSTOMER = "cmx34m6qu000008jpddsm9vr6";
const COMPANY = "company1";
const TREASURY = "cmx3b5uc80000008i7p4vez6y2";
const AMOUNT = 200;
const PAYDATE = new Date("2026-12-18");

async function main() {
  try {
    await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: CUSTOMER } });
      if (!customer) throw new Error("no customer");
      const dist = await distributeCustomerPaymentToOrders(tx as never, CUSTOMER, COMPANY, AMOUNT);
      console.log("1 distribute ok", JSON.stringify(dist));
      await tx.customer.update({ where: { id: CUSTOMER }, data: { remainingDebt: Number(customer.remainingDebt) - AMOUNT, lastPaymentDate: PAYDATE } });
      console.log("2 customer update ok");
      await tx.customerLedger.upsert({
        where: { customerId_companyId: { customerId: CUSTOMER, companyId: COMPANY } },
        update: { balance: { decrement: AMOUNT } },
        create: { customerId: CUSTOMER, companyId: COMPANY, balance: -AMOUNT },
      });
      console.log("3 ledger ok");
      const record = await tx.customerPayment.create({
        data: { customerId: CUSTOMER, companyId: COMPANY, treasuryId: TREASURY, amount: AMOUNT, paymentDate: PAYDATE, notes: "diag" },
      });
      console.log("4 payment row ok", record.id);
      await postTreasuryTransaction(tx as never, {
        companyId: COMPANY,
        treasuryId: TREASURY,
        direction: "IN",
        voucherType: "RECEIPT",
        amount: AMOUNT,
        transactionDate: PAYDATE,
        description: "DIAG collection probe",
        partyType: "CUSTOMER",
        customerId: CUSTOMER,
        customerPaymentId: record.id,
        createdBy: "user-amr-accountant",
        skipSideEffects: true,
      });
      console.log("5 treasury ok");
      const cash = await resolveAccountId(tx as never, COMPANY, "CASH");
      const recv = await resolveAccountId(tx as never, COMPANY, "CUSTOMER_RECEIVABLE");
      await postJournalEntry(tx as never, {
        companyId: COMPANY, date: PAYDATE, description: "DIAG", referenceType: "CUSTOMER_PAYMENT", referenceId: record.id,
        lines: [{ accountId: cash, debit: AMOUNT }, { accountId: recv, credit: AMOUNT }],
      });
      console.log("6 entry ok");
      throw new Error("ROLLBACK_ON_PURPOSE");
    });
  } catch (e) {
    const err = e as Error & { code?: string; status?: number };
    console.log("ERROR:", err.message, "| code:", err.code ?? "-", "| status:", err.status ?? "-");
  } finally {
    await prisma.$disconnect();
  }
}
main();
