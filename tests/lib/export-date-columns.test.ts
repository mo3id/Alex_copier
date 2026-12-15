import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Every export that carries a date must type that exact column as a date, so
// the workbook gets a sortable date cell instead of a string that looks like
// one. The index matters: a date type on the wrong column is still a bug.
const PAGES: { file: string; header: string }[] = [
  { file: "src/app/(dashboard)/treasury/page.tsx", header: 't("treasury.date")' },
  { file: "src/app/(dashboard)/sales/page.tsx", header: 't("common.date")' },
  { file: "src/app/(dashboard)/expenses/page.tsx", header: 't("common.date")' },
  { file: "src/app/(dashboard)/settlements/page.tsx", header: 't("common.date")' },
  { file: "src/app/(dashboard)/customers/balances/page.tsx", header: 't("customers.lastPayment")' },
  { file: "src/app/(dashboard)/suppliers/balances/page.tsx", header: 't("suppliers.lastOrder")' },
  { file: "src/app/(dashboard)/workshop/page.tsx", header: 't("workshop.movements.date")' },
];

function block(source: string, start: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote && source[i - 1] !== "\\") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "[" || ch === "(" || ch === "{") depth++;
    else if (ch === "]" || ch === ")" || ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error("unbalanced block");
}

function items(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (let i = 0; i < list.length; i++) {
    const ch = list[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "[" || ch === "(" || ch === "{") depth++;
    else if (ch === "]" || ch === ")" || ch === "}") depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

describe("export date columns", () => {
  for (const { file, header } of PAGES) {
    it(`${file} types ${header} as a date in its own column`, () => {
      const source = readFileSync(file, "utf8");

      const headersStart = source.indexOf("headers: [");
      expect(headersStart).toBeGreaterThan(-1);
      const headers = items(block(source, headersStart + "headers: ".length).slice(1, -1));
      const dateIndex = headers.indexOf(header);
      expect(dateIndex, `${file} has no ${header} column`).toBeGreaterThan(-1);

      const button = /<ExportButton[^>]*>/.exec(source)?.[0] ?? "";
      const typesSource = /columnTypes=\{\[([^\]]*)\]\}/.exec(button)?.[1];
      expect(typesSource, `${file} declares no column types`).toBeTruthy();
      const types = items(typesSource as string).map((entry) => entry.replace(/^["']|["']$/g, ""));

      expect(types[dateIndex], `${file} column ${dateIndex + 1} is typed "${types[dateIndex]}"`).toBe("date");
    });
  }
});
