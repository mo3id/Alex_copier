import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * مفيش فشل بيتبلع.
 *
 * The class the tester hates most: a save, a delete or a post that fails and
 * leaves the screen looking fine. Every mutation a client screen sends has to be
 * looked at — an `.ok`/`.status` check with a message behind it — and no mutation
 * may end in an empty catch.
 *
 * This walks the client screens and checks the function that sends each POST,
 * PUT, PATCH and DELETE. Reads are not covered: a list that fails already has its
 * own empty state, and a rule that flagged every one of them would be noise.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(rel);
  }
  return out;
}

/** What counts as telling the user: an error state, a toast, a banner, a refusal. */
const FEEDBACK =
  /\.ok\b|\.status\s*===|set[A-Za-z]*(?:Error|Failed|Banner|Block|Message|Notice|Warning|Mismatch|InvalidRowIndex)|toast\.(?:error|info|success)|toastError|toastInfo|toastSuccess|failVoucher|refuse\(|apiError\(/;

const files = [...walk("src/app"), ...walk("src/components")]
  .filter((rel) => !rel.includes("generated"))
  .map((rel) => ({ rel, text: fs.readFileSync(path.join(process.cwd(), rel), "utf8") }))
  .filter(({ text }) => text.includes("use client"));

/**
 * The one place allowed to stay quiet, with the reason it is allowed:
 * the notification bell sits above the toast provider, so it has no message to
 * show. Its failure is visible instead — the count does not come down, and the
 * page's own «علّم كمقروء» buttons now report their failures properly.
 */
const ALLOWED_SILENT = new Set(["src/components/NotificationsProvider.tsx"]);

describe("no mutation fails in silence", () => {
  it("every save, delete or post is checked, and says something when it fails", () => {
    const silent: string[] = [];
    let sites = 0;
    for (const { rel, text } of files) {
      for (const match of text.matchAll(/method:\s*"(POST|PUT|PATCH|DELETE)"/g)) {
        sites += 1;
        const before = text.slice(0, match.index);
        // Only a real function declaration counts: matching any `name(` pulled
        // in a useMemo far above and made the window span other functions.
        const declarations = [...before.matchAll(/(?:const|let)\s+[A-Za-z0-9_]+\s*=\s*(?:useCallback\(\s*)?async\b|(?:const|let)\s+[A-Za-z0-9_]+\s*=\s*\(|(?:async\s+)?function\s+[A-Za-z0-9_]+\s*\(/g)];
        const start = declarations.length ? declarations[declarations.length - 1].index! : Math.max(0, match.index! - 1500);
        const next = /\n  (?:const|function|useEffect|useCallback)\b/.exec(text.slice(match.index));
        const end = match.index! + (next ? next.index : 4000);
        if (!FEEDBACK.test(text.slice(start, end)) && !ALLOWED_SILENT.has(rel)) {
          silent.push(`${rel}:${text.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    // The scan has to be looking at something: a rule that finds no mutations
    // would pass by accident.
    expect(sites).toBeGreaterThan(100);
    expect(silent).toEqual([]);
  });

  it("no mutation ends in an empty catch", () => {
    // Only the function that sends the mutation counts: a page can hold a
    // harmless empty catch for a company dropdown next to a real save.
    const swallowed: string[] = [];
    for (const { rel, text } of files) {
      for (const match of text.matchAll(/method:\s*"(POST|PUT|PATCH|DELETE)"/g)) {
        const before = text.slice(0, match.index);
        // Only a real function declaration counts: matching any `name(` pulled
        // in a useMemo far above and made the window span other functions.
        const declarations = [...before.matchAll(/(?:const|let)\s+[A-Za-z0-9_]+\s*=\s*(?:useCallback\(\s*)?async\b|(?:const|let)\s+[A-Za-z0-9_]+\s*=\s*\(|(?:async\s+)?function\s+[A-Za-z0-9_]+\s*\(/g)];
        const start = declarations.length ? declarations[declarations.length - 1].index! : Math.max(0, match.index! - 1500);
        const next = /\n  (?:const|function|useEffect|useCallback)\b/.exec(text.slice(match.index));
        const end = match.index! + (next ? next.index : 4000);
        const body = text.slice(start, end);
        if (/\.catch\(\s*(?:\(\s*\))?\s*=>\s*\{\s*\}\s*\)/.test(body)) {
          swallowed.push(`${rel}:${text.slice(0, match.index).split("\n").length}`);
        }
      }
    }
    expect(swallowed).toEqual([]);
  });

  it("the last-price lookup does not pass a failed request off as «no history»", () => {
    for (const rel of ["src/app/(dashboard)/sales/page.tsx", "src/app/(dashboard)/purchases/page.tsx"]) {
      const text = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(text, `${rel}: a dropped price lookup must not read as «no previous price»`).toContain("setPriceHistoryFailed(true)");
      expect(text).toContain('t("ui.couldNotLoadTheLastPrice")');
    }
  });
});
