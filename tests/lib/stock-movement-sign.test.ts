import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * One sign convention for the stock ledger: `StockMovement.quantity` is always a
 * positive magnitude, and the direction comes from `movementType`. A movement
 * written with a negative quantity would make the ledger and the inventory row
 * disagree — which is the drift this pins against.
 */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "generated") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith(".ts")) out.push(full);
  }
  return out;
}

const files = sourceFiles(join(process.cwd(), "src"));

describe("the stock ledger's sign convention", () => {
  it("never writes a stock movement with a negative quantity", () => {
    const offenders = files.filter((file) => {
      const source = readFileSync(file, "utf8");
      const blocks = source.match(/stockMovement\.create\(\{[\s\S]{0,400}?\}\)/g) ?? [];
      return blocks.some((block) => /quantity:\s*-/.test(block));
    });
    expect(offenders.map((f) => f.replace(process.cwd() + "/", ""))).toEqual([]);
  });

  it("keeps the outflow types in one place", () => {
    const helper = readFileSync(join(process.cwd(), "src/lib/stock-movement-helper.ts"), "utf8");
    // The outflow rows the purchase side writes are the ones the reviewer read
    // as "+5 even though they are outflow": positive magnitude, OUT by type.
    expect(helper).toContain('movementType: "PURCHASE_RETURN_OUT"');
    expect(helper).not.toMatch(/movementType: "PURCHASE_RETURN_OUT"[\s\S]{0,120}?quantity:\s*-/);
  });
});
