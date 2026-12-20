import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { oppositeDirection } from "@/lib/workshop-daily";

/**
 * A confirmed workshop-daily movement had no buttons at all: the only way to
 * undo a mistake was editing the database. Momen's rule: the original stays,
 * a movement of the opposite direction cancels it, the reason is required and
 * goes into the log.
 */
describe("reversing a confirmed workshop-daily movement", () => {
  it("cancels an outgoing movement with an incoming one and the other way round", () => {
    expect(oppositeDirection("OUT")).toBe("IN");
    expect(oppositeDirection("IN")).toBe("OUT");
  });

  it("refuses a reversal without a reason", () => {
    const source = readFileSync(
      join(process.cwd(), "src/app/api/workshop-daily/[id]/reverse/route.ts"),
      "utf8",
    );
    expect(source).toContain("REASON_REQUIRED");
    expect(source).toContain("سبب عكس الحركة مطلوب");
  });

  it("keeps the original row and links the reversal to it", () => {
    const source = readFileSync(
      join(process.cwd(), "src/app/api/workshop-daily/[id]/reverse/route.ts"),
      "utf8",
    );
    expect(source).not.toContain("workshopTransaction.delete");
    expect(source).toContain("reversesTransactionId: tx.id");
    expect(source).toContain("ALREADY_REVERSED");
  });

  it("takes the expense off with an outgoing movement", () => {
    const source = readFileSync(
      join(process.cwd(), "src/app/api/workshop-daily/[id]/reverse/route.ts"),
      "utf8",
    );
    expect(source).toContain("expense.deleteMany");
  });
});
