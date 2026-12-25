import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * السجل يقول «عكس»، مش «حذف».
 *
 * A settlement delete left an audit row reading JournalEntry/DELETE for
 * JE-2026-DP88WZKK, and the entry was still in the ledger: the path reverses it
 * and never deletes it. Nothing in the application deletes a journal entry —
 * only the purge script does — so a DELETE row names something that still
 * exists, which is what makes an auditor stop trusting the log.
 */
const audit = fs.readFileSync(path.join(process.cwd(), "src/lib/audit.ts"), "utf8");

describe("the journal entry audit", () => {
  it("records a reversal, not a deletion", () => {
    const journalAudit = audit.slice(audit.indexOf("export async function auditEntryDeletion"), audit.indexOf("export async function auditEntryDeletion") + 2000);
    expect(journalAudit).toContain('action: "REVERSE"');
    expect(journalAudit).not.toContain('action: "DELETE"');
  });

  // The one place allowed to delete an entry is the journal screen's own route,
  // and only for an entry no document answers: reason required, audit row with
  // the whole entry written first. Every other path reverses.
  it("only the journal screen's delete route removes an entry", () => {
    const roots = ["src/app", "src/lib", "src/components"];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const rel = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(rel);
        else if (/\.(ts|tsx)$/.test(entry.name)) {
          const source = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
          if (/journalEntry(Item)?\.(delete|deleteMany)\s*\(/.test(source)) offenders.push(rel);
        }
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([path.join("src/app/api/accounting/journal/[id]/route.ts")]);
  });

  it("that route writes the entry into the log before it deletes, and asks for a reason", () => {
    const route = fs.readFileSync(
      path.join(process.cwd(), "src/app/api/accounting/journal/[id]/route.ts"),
      "utf8",
    );
    const logAt = route.indexOf("recordAudit(");
    const deleteAt = route.indexOf("journalEntryItem.deleteMany");
    expect(logAt).toBeGreaterThan(-1);
    expect(deleteAt).toBeGreaterThan(logAt);
    expect(route).toContain('action: "DELETE"');
    expect(route).toContain("reason.length < 5");
    expect(route).toContain('"GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"');
  });
});
