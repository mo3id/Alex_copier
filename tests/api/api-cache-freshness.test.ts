import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * Regression guard for the stale-list defect (defect 6).
 *
 * Reference lists (sales categories, companies, engineer options, VAT rate) are
 * read by screens that mutate them and refetch right after the write. A
 * `max-age > 0` browser cache made that refetch return the pre-write copy: a
 * deleted row stayed on screen and a second delete answered
 * «السجل المطلوب غير موجود». The server-side reference cache already saves the
 * database read, so the browser copy only has to revalidate.
 */
const API_ROOT = join(process.cwd(), "src/app/api");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

const MAX_AGE = /max-age\s*=\s*(\d+)/;

describe("API list responses never tell the browser to serve a stale copy", () => {
  it("no route sets Cache-Control with max-age greater than 0", () => {
    const offenders: string[] = [];
    for (const file of walk(API_ROOT)) {
      const source = readFileSync(file, "utf8");
      const headerLines = source
        .split("\n")
        .filter((line) => line.includes("Cache-Control"));
      for (const line of headerLines) {
        const match = MAX_AGE.exec(line);
        if (match && Number(match[1]) > 0) {
          offenders.push(`${file.replace(process.cwd() + "/", "")}: ${line.trim()}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("the four reference endpoints revalidate instead of expiring", () => {
    const files = [
      "src/app/api/sales-categories/route.ts",
      "src/app/api/companies/route.ts",
      "src/app/api/engineers/options/route.ts",
      "src/app/api/settings/vat/route.ts",
    ];
    for (const rel of files) {
      const source = readFileSync(join(process.cwd(), rel), "utf8");
      expect(source).toContain("max-age=0, must-revalidate");
    }
  });
});
