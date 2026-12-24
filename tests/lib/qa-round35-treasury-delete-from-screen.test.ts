import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The treasury screen refused a delete on its own, from a count that included
 * cancelled and deleted vouchers: the three empty treasuries could not be removed
 * from the screen, no request was ever sent, and the refusal named a different
 * treasury with its own count. The server owns that decision.
 */
const source = fs.readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/treasury/page.tsx"),
  "utf8",
);

describe("deleting a treasury from the screen", () => {
  it("does not pre-check a voucher count before asking the server", () => {
    expect(source).not.toContain("_count?.transactions ?? 0");
    expect(source).not.toContain("theTreasuryHasMovementsIt");
  });

  it("sends the delete and shows the server's own answer", () => {
    const handler = source.slice(source.indexOf("const handleDeleteTreasury"));
    expect(handler).toContain("/api/treasury/${tr.id}?force=true");
    // The refusal text is the server's, not a sentence the screen invents.
    expect(handler).toContain("data.error");
  });

  it("keeps a refusal on the page with the treasury's own name", () => {
    // A toast that disappears is how the refusal went unread; the reason, the
    // name and the count stay on the screen now.
    const handler = source.slice(source.indexOf("const handleDeleteTreasury"));
    expect(handler).toContain("setDeleteBlocked({");
    expect(handler).toContain("name: tr.name");
    expect(source).toContain("deleteBlocked.message");
  });
});
