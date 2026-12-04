import { describe, expect, it } from "vitest";
import { localizeJournalDescription } from "@/lib/journal-description";

describe("localizeJournalDescription (T32, T34)", () => {
  it("translates contract collection and shows the document number", () => {
    expect(localizeJournalDescription("Contract collection CTR-2026-0001")).toBe("تحصيل عقد رقم CTR-2026-0001");
  });
  it("cleans the test expense description", () => {
    expect(localizeJournalDescription("TEST momen test - expense 30 general")).toBe("TEST momen test - مصروف عام 30");
  });
  it("uses one form for account references", () => {
    expect(localizeJournalDescription("من ح/ 101 الي ح/ 202")).toBe("من ح/101 إلى ح/202");
  });
  it("shortens raw ids in refunds", () => {
    expect(localizeJournalDescription("Sales return refund (cmabcdef123456789)")).toBe("رد مبلغ مرتجع مبيعات (456789)");
  });
  it("leaves Arabic text alone and handles empty", () => {
    expect(localizeJournalDescription("مصروف (إيجار): شهر 12")).toBe("مصروف (إيجار): شهر 12");
    expect(localizeJournalDescription(null)).toBe("");
  });
});
