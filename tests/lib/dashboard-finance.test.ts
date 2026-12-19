import { describe, it, expect } from "vitest";
import {
  ageBucketForDays,
  ageReceivables,
  changePct,
  daysBetween,
  round2,
  sortAlertsByMoney,
  summariseMargin,
  type LedgerBalanceRow,
  type OpenInvoiceRow,
} from "@/lib/dashboard-finance";

const NOW = new Date("2026-12-19T10:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

const ledger = (rows: Partial<LedgerBalanceRow>[]): LedgerBalanceRow[] =>
  rows.map((row, index) => ({
    customerId: row.customerId ?? `c${index}`,
    customerName: row.customerName ?? `عميل ${index}`,
    companyId: row.companyId ?? "company1",
    companyName: row.companyName ?? "شركة",
    balance: row.balance ?? 0,
  }));

const invoice = (id: string, customerId: string, days: number, remaining: number): OpenInvoiceRow => ({
  id,
  customerId,
  orderDate: daysAgo(days),
  remaining,
});

describe("ageing buckets", () => {
  it("puts a receivable in the bucket its age belongs to", () => {
    expect(ageBucketForDays(0)).toBe("0-30");
    expect(ageBucketForDays(30)).toBe("0-30");
    expect(ageBucketForDays(31)).toBe("31-60");
    expect(ageBucketForDays(60)).toBe("31-60");
    expect(ageBucketForDays(61)).toBe("61-90");
    expect(ageBucketForDays(90)).toBe("61-90");
    expect(ageBucketForDays(91)).toBe("90+");
  });

  it("never returns a negative age for a future-dated invoice", () => {
    expect(daysBetween(new Date(NOW.getTime() + 86_400_000), NOW)).toBe(0);
  });
});

describe("ageReceivables", () => {
  it("totals the ledger, not the invoices", () => {
    const summary = ageReceivables(
      ledger([{ customerId: "a", balance: 10_000 }]),
      [invoice("i1", "a", 10, 12_000)],
      NOW,
    );
    expect(summary.total).toBe(10_000);
    expect(summary.openInvoicesTotal).toBe(12_000);
    // The ledger covers the oldest 10,000 of a 12,000 invoice.
    expect(summary.buckets.find((bucket) => bucket.key === "0-30")?.amount).toBe(10_000);
  });

  it("applies the balance to the oldest invoices first", () => {
    const summary = ageReceivables(
      ledger([{ customerId: "a", balance: 15_000 }]),
      [
        invoice("old", "a", 100, 10_000),
        invoice("new", "a", 5, 10_000),
      ],
      NOW,
    );
    const amount = (key: string) => summary.buckets.find((bucket) => bucket.key === key)?.amount;
    expect(amount("90+")).toBe(10_000);
    expect(amount("0-30")).toBe(5_000);
    expect(summary.total).toBe(15_000);
    expect(summary.top[0].oldestDays).toBe(100);
  });

  it("puts a balance no invoice explains in its own bucket instead of ageing it as new", () => {
    const summary = ageReceivables(
      ledger([{ customerId: "a", balance: 8_000 }]),
      [invoice("old", "a", 40, 3_000)],
      NOW,
    );
    const amount = (key: string) => summary.buckets.find((bucket) => bucket.key === key)?.amount;
    expect(amount("31-60")).toBe(3_000);
    expect(amount("no_invoice")).toBe(5_000);
  });

  it("reports invoices the ledger does not cover instead of dropping them", () => {
    const summary = ageReceivables(
      ledger([{ customerId: "a", balance: 4_000 }]),
      [invoice("i1", "a", 20, 6_000)],
      NOW,
    );
    expect(summary.uncoveredInvoices).toBe(2_000);
    expect(summary.total).toBe(4_000);
  });

  it("ignores credit balances and sorts the biggest debtors first", () => {
    const summary = ageReceivables(
      ledger([
        { customerId: "a", balance: 5_000 },
        { customerId: "b", balance: 12_000 },
        { customerId: "c", balance: -3_000 },
      ]),
      [],
      NOW,
    );
    expect(summary.total).toBe(17_000);
    expect(summary.customers).toBe(2);
    expect(summary.top.map((row) => row.customerId)).toEqual(["b", "a"]);
  });

  it("keeps the total equal to the sum of its buckets", () => {
    const summary = ageReceivables(
      ledger([
        { customerId: "a", balance: 9_500 },
        { customerId: "b", balance: 21_250 },
        { customerId: "c", balance: 16_500 },
      ]),
      [
        invoice("1", "a", 12, 9_500),
        invoice("2", "b", 200, 20_000),
        invoice("3", "b", 45, 1_250),
      ],
      NOW,
    );
    const bucketTotal = summary.buckets.reduce((sum, bucket) => sum + bucket.amount, 0);
    expect(round2(bucketTotal)).toBe(summary.total);
  });
});

describe("margin", () => {
  it("reports a percentage against revenue", () => {
    const summary = summariseMargin(100_000, 60_000);
    expect(summary.margin).toBe(40_000);
    expect(summary.marginPct).toBe(40);
  });

  it("returns a null percentage instead of 0% when nothing was sold", () => {
    const summary = summariseMargin(0, 0);
    expect(summary.margin).toBe(0);
    expect(summary.marginPct).toBeNull();
  });

  it("keeps a loss negative", () => {
    const summary = summariseMargin(1_000, 1_500);
    expect(summary.margin).toBe(-500);
    expect(summary.marginPct).toBe(-50);
  });
});

describe("comparison", () => {
  it("has nothing to compare against a zero period", () => {
    expect(changePct(500, 0)).toBeNull();
  });
  it("computes the change against the previous figure", () => {
    expect(changePct(150, 100)).toBe(50);
    expect(changePct(50, 100)).toBe(-50);
  });
});

describe("alert ordering", () => {
  it("puts the biggest amount first, whatever its severity", () => {
    const sorted = sortAlertsByMoney([
      { kind: "LOW_STOCK", severity: "MEDIUM" as const, count: 44, href: "/inventory" },
      { kind: "NEGATIVE_TREASURY", severity: "HIGH" as const, count: 4, amount: 99_216, href: "/treasury" },
      { kind: "DEAD_STOCK", severity: "MEDIUM" as const, count: 408, amount: 3_958_750, href: "/inventory" },
    ]);
    expect(sorted.map((alert) => alert.kind)).toEqual([
      "DEAD_STOCK",
      "NEGATIVE_TREASURY",
      "LOW_STOCK",
    ]);
  });

  it("falls back to severity, then count, when no money is attached", () => {
    const sorted = sortAlertsByMoney([
      { kind: "CONTRACTS_EXPIRING", severity: "MEDIUM" as const, count: 42, href: "/contracts" },
      { kind: "CONTRACTS_EXPIRED", severity: "HIGH" as const, count: 126, href: "/contracts" },
      { kind: "OPEN_REQUESTS", severity: "MEDIUM" as const, count: 60, href: "/service-requests" },
    ]);
    expect(sorted.map((alert) => alert.kind)).toEqual([
      "CONTRACTS_EXPIRED",
      "OPEN_REQUESTS",
      "CONTRACTS_EXPIRING",
    ]);
  });
});
