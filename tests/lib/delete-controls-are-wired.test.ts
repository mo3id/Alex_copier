import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * كل زرار حذف بيفتح حاجة.
 *
 * The return row's «حذف السجل» did nothing: the dialog existed, but it was
 * rendered inside the settle modal, so it could only appear while another modal
 * was already open. A delete control that opens nothing is worse on a money
 * document than anywhere else — the accountant cannot correct a wrong return at
 * all — so the wiring is checked here.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.tsx$/.test(entry.name)) out.push(rel);
  }
  return out;
}

const screens = walk("src/app").map((rel) => ({ rel, text: fs.readFileSync(path.join(process.cwd(), rel), "utf8") }));

describe("every delete control has something behind it", () => {
  it("a delete dialog is never rendered inside another modal", () => {
    const nested: string[] = [];
    for (const { rel, text } of screens) {
      for (const match of text.matchAll(/<GuardedDeleteDialog/g)) {
        const before = text.slice(0, match.index);
        const opened = (before.match(/<FormModal\b/g) ?? []).length;
        const closed = (before.match(/<\/FormModal>/g) ?? []).length;
        if (opened > closed) nested.push(rel);
      }
    }
    // A dialog inside a modal can only appear while that modal is open, which
    // is how the return delete button came to do nothing at all.
    expect(nested).toEqual([]);
  });

  it("every delete dialog is opened by state and confirms into a handler", () => {
    for (const { rel, text } of screens) {
      for (const match of text.matchAll(/<GuardedDeleteDialog[\s\S]{0,2000}?\/>/g)) {
        expect(match[0], `${rel}: a delete dialog with no open state`).toContain("open=");
        expect(match[0], `${rel}: a delete dialog that confirms into nothing`).toContain("onConfirm=");
      }
    }
  });

  it("every dangerous row action carries a handler", () => {
    const dead: string[] = [];
    for (const { rel, text } of screens) {
      for (const match of text.matchAll(/<RowAction\b[^>]*tone="danger"[^>]*\/>/g)) {
        if (!/onClick=/.test(match[0])) dead.push(`${rel}: ${match[0].slice(0, 70)}`);
      }
    }
    expect(dead).toEqual([]);
  });
});
