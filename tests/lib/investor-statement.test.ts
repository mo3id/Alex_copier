import { describe, expect, it } from "vitest";
import {
  buildInvestorStatement,
  buildInvestorStatementPrintHtml,
} from "@/lib/investor-statement";

describe("buildInvestorStatement", () => {
  it("accrues the fixed monthly profit even when ownership is 0% or unset (QA7 T8)", () => {
    for (const ownershipPct of [0, null]) {
      const statement = buildInvestorStatement(
        {
          id: "inv-0",
          name: "مستثمر بدون نسبة",
          investedAmount: 100,
          ownershipPct,
          monthlyProfit: 40000,
          isActive: true,
          createdAt: "2026-12-02T08:32:25.462Z",
        },
        [],
        [],
        new Date("2026-12-03T12:00:00.000Z"),
      );
      expect(statement.totalProfits).toBe(40000);
      expect(statement.entries[0].isAutoMonthly).toBe(true);
    }
  });

  it("accrues monthly profit from createdAt month when no explicit distribution exists", () => {
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "محمد شحته",
        investedAmount: 2500000,
        ownershipPct: 10,
        monthlyProfit: 40000,
        isActive: true,
        createdAt: "2026-12-02T08:32:25.462Z",
      },
      [],
      [],
      new Date("2026-12-03T12:00:00.000Z"),
    );

    expect(statement.totalProfits).toBe(40000);
    expect(statement.totalPaid).toBe(0);
    expect(statement.balance).toBe(40000);
    expect(statement.profitsCount).toBe(1);
    expect(statement.entries).toHaveLength(1);
    expect(statement.entries[0].isAutoMonthly).toBe(true);
    expect(statement.entries[0].runningBalance).toBe(40000);
  });

  it("accrues across multiple months and deducts partial payments chronologically", () => {
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "مستثمر",
        investedAmount: 1000000,
        ownershipPct: 10,
        monthlyProfit: 20000,
        isActive: true,
        createdAt: "2026-10-05T10:00:00.000Z",
      },
      [],
      [
        {
          id: "tx-1",
          voucherNumber: "PAY-2026-0010",
          voucherType: "PAYMENT",
          direction: "OUT",
          amount: 15000,
          transactionDate: "2026-10-20T10:00:00.000Z",
          description: "دفعة أكتوبر",
          status: "POSTED",
          reversedTransactionId: null,
          treasury: { id: "tr-1", name: "الخزينة الرئيسية" },
        },
        {
          id: "tx-2",
          voucherNumber: "PAY-2026-0022",
          voucherType: "PAYMENT",
          direction: "OUT",
          amount: 30000,
          transactionDate: "2026-11-25T10:00:00.000Z",
          description: "دفعة نوفمبر",
          status: "POSTED",
          reversedTransactionId: null,
          treasury: { id: "tr-1", name: "الخزينة الرئيسية" },
        },
      ],
      new Date("2026-12-03T12:00:00.000Z"),
    );

    // 3 months (Oct, Nov, Dec) * 20,000 = 60,000
    expect(statement.totalProfits).toBe(60000);
    expect(statement.totalPaid).toBe(45000);
    expect(statement.balance).toBe(15000);
    expect(statement.lastPaymentAmount).toBe(30000);
    expect(statement.lastPaymentDate).toBe("2026-11-25");

    const balances = statement.entries.map((e) => e.runningBalance);
    // Oct profit (+20k) -> Oct pay (-15k = 5k) -> Nov profit (+20k = 25k) -> Nov pay (-30k = -5k) -> Dec profit (+20k = 15k)
    expect(balances).toEqual([20000, 5000, 25000, -5000, 15000]);
  });

  it("uses explicit InvestorDistribution instead of auto monthlyProfit for the same month", () => {
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "مستثمر",
        investedAmount: 500000,
        ownershipPct: 10,
        monthlyProfit: 10000,
        isActive: true,
        createdAt: "2026-11-01T10:00:00.000Z",
      },
      [
        {
          id: "dist-1",
          amount: 14500,
          createdAt: "2026-11-30T10:00:00.000Z",
          cycle: { id: "cyc-1", cycleDate: "2026-11-30T10:00:00.000Z", notes: "تسوية نوفمبر" },
        },
      ],
      [],
      new Date("2026-12-03T12:00:00.000Z"),
    );

    // Nov uses explicit 14,500; Dec uses monthlyProfit 10,000 -> total 24,500
    expect(statement.totalProfits).toBe(24500);
    expect(statement.profitsCount).toBe(2);
    expect(statement.entries[0].isAutoMonthly).toBe(false);
    expect(statement.entries[1].isAutoMonthly).toBe(true);
  });

  it("excludes reversed payment pairs and isolates IN capital deposits from profit balance", () => {
    const statement = buildInvestorStatement(
      {
        id: "inv-1",
        name: "مستثمر",
        investedAmount: 100000,
        ownershipPct: 10,
        monthlyProfit: 10000,
        isActive: true,
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      [],
      [
        {
          id: "tx-pay-rev",
          voucherNumber: "PAY-1",
          voucherType: "PAYMENT",
          direction: "OUT",
          amount: 5000,
          transactionDate: "2026-12-01T12:00:00.000Z",
          description: "دفعة خاطئة",
          status: "POSTED",
          reversedTransactionId: null,
        },
        {
          id: "tx-rev",
          voucherNumber: "RCV-1",
          voucherType: "RECEIPT",
          direction: "IN",
          amount: 5000,
          transactionDate: "2026-12-01T13:00:00.000Z",
          description: "عكس دفعة",
          status: "POSTED",
          reversedTransactionId: "tx-pay-rev",
        },
        {
          id: "tx-cap-in",
          voucherNumber: "RCV-2",
          voucherType: "RECEIPT",
          direction: "IN",
          amount: 50000,
          transactionDate: "2026-12-02T10:00:00.000Z",
          description: "زيادة رأس مال",
          status: "POSTED",
          reversedTransactionId: null,
        },
      ],
      new Date("2026-12-03T12:00:00.000Z"),
    );

    expect(statement.totalProfits).toBe(10000);
    expect(statement.totalPaid).toBe(0);
    expect(statement.balance).toBe(10000);
    expect(statement.totalCapitalDeposited).toBe(50000);
    expect(statement.entries.some((e) => e.id === "tx-pay-rev")).toBe(false);
    expect(statement.entries.some((e) => e.id === "tx-cap-in" && e.kind === "CAPITAL_IN")).toBe(true);
  });

  it("stops accruing monthly profits after updatedAt when investor is inactive", () => {
    const statement = buildInvestorStatement(
      {
        id: "inv-2",
        name: "مستثمر متوقف",
        investedAmount: 200000,
        ownershipPct: 10,
        monthlyProfit: 5000,
        isActive: false,
        createdAt: "2026-10-01T10:00:00.000Z",
        updatedAt: "2026-10-25T10:00:00.000Z",
      },
      [],
      [],
      new Date("2026-12-03T12:00:00.000Z"),
    );

    expect(statement.totalProfits).toBe(5000);
    expect(statement.profitsCount).toBe(1);
  });

  it("escapes HTML in buildInvestorStatementPrintHtml", () => {
    const statement = buildInvestorStatement(
      {
        id: "inv-xss",
        name: `<script>alert("x")</script>`,
        investedAmount: 10000,
        ownershipPct: 10,
        monthlyProfit: 1000,
        isActive: true,
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      [],
      [],
      new Date("2026-12-03T12:00:00.000Z"),
    );

    const html = buildInvestorStatementPrintHtml(statement, "2026-12-03");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });
});
