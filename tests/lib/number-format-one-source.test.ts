import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { formatCountAr, formatMoneyAr, formatNumberAr } from "@/lib/format-number";

/**
 * ت17 of the QA round: the same amount read two ways on two screens.
 *
 * The screens had grown a mix of hard-coded `toLocaleString("en-US")` calls,
 * browser defaults and ar-EG Arabic-Indic digits, so 25,030 on a card sat above
 * ٣٠ in the table underneath it. Every number now goes through one formatter,
 * and this test keeps the next screen from picking its own style:
 *   1. no source file may name a locale for toLocaleString by hand
 *   2. the house style is Latin digits with the reader's grouping, never ١٢٣
 *
 * Read statically, so it covers the whole app in a few milliseconds.
 */

const SRC_DIR = path.join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const ARABIC_INDIC = /[\u0660-\u0669]/;

describe("number formatting has one source", () => {
  it("no screen hard-codes a locale on toLocaleString", () => {
    const offenders = sourceFiles(SRC_DIR)
      .filter((file) => /toLocaleString\(\s*["']en-US["']\s*\)/.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(process.cwd(), file));

    expect(offenders).toEqual([]);
  });

  it("an amount keeps Latin digits and thousands grouping", () => {
    expect(formatNumberAr(25030)).toBe("25,030");
    expect(formatNumberAr(1234567.891)).toBe("1,234,567.89");
    expect(formatNumberAr("8500")).toBe("8,500");
    expect(ARABIC_INDIC.test(formatNumberAr(25030))).toBe(false);
  });

  it("a missing or broken amount reads as zero, never as NaN on paper", () => {
    expect(formatNumberAr(null)).toBe("0");
    expect(formatNumberAr(undefined)).toBe("0");
    expect(formatNumberAr(Number.NaN)).toBe("0");
  });

  it("counts drop the decimals and money keeps the currency word", () => {
    expect(formatCountAr(12.6)).toBe("13");
    expect(formatMoneyAr(1500)).toBe("1,500 ج.م");
  });
});
