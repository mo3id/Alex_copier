import { describe, it, expect } from "vitest";
import { noAnswerMessage } from "@/lib/api-client";

describe("a delete that never got an answer", () => {
  it("says the record is probably still there instead of staying silent", () => {
    const line = noAnswerMessage("حذف أمر الشراء PO-2026-000028", (key) => key);
    // Silence was the defect: the screen stayed unchanged and nobody knew why.
    expect(line).toContain("PO-2026-000028");
    expect(line.length).toBeGreaterThan(20);
  });
});
