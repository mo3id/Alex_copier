import { describe, expect, it } from "vitest";
import { afterEntryDeleted } from "@/lib/journal-list-state";

const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("D10: the «X قيد» badge moves with the delete", () => {
  it("drops the row and the count together", () => {
    const after = afterEntryDeleted({ entries: rows, total: 3, page: 1 }, "b");
    expect(after.entries.map((row) => row.id)).toEqual(["a", "c"]);
    expect(after.total).toBe(2);
    expect(after.page).toBe(1);
  });

  it("never reads a negative count", () => {
    const after = afterEntryDeleted({ entries: [{ id: "a" }], total: 0, page: 1 }, "a");
    expect(after.total).toBe(0);
    expect(after.entries).toEqual([]);
  });

  it("steps back off a page the delete emptied", () => {
    const after = afterEntryDeleted({ entries: [{ id: "z" }], total: 11, page: 2 }, "z");
    expect(after.entries).toEqual([]);
    expect(after.page).toBe(1);
    expect(after.total).toBe(10);
  });

  it("leaves the count alone when the row was not in this page", () => {
    const after = afterEntryDeleted({ entries: rows, total: 3, page: 1 }, "not-here");
    expect(after.total).toBe(3);
    expect(after.entries).toHaveLength(3);
  });
});
