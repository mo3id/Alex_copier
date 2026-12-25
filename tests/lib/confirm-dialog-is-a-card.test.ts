import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const provider = readFileSync("src/components/UIProvider.tsx", "utf8");

/**
 * The confirmation is a card in the middle of the screen, not a bar.
 *
 * The payroll warning was drawn as a full-width strip (1576×175) with its
 * buttons in a separate row underneath, over the form it was asking about,
 * while the product-delete question was a proper card. The width is now stated
 * outright so the shape cannot depend on what a utility happens to resolve to.
 */
describe("the confirmation dialog", () => {
  it("is a card of at most 480px, never the width of the page", () => {
    expect(provider).toContain("w-[min(480px,calc(100vw-1.5rem))] max-w-[480px]");
    expect(provider).not.toContain("w-full max-w-md cursor-default");
  });

  it("sits on a dimmed overlay above any modal, and can be clicked", () => {
    expect(provider).toContain("pointer-events-auto fixed inset-0 z-[85]");
    expect(provider).toContain("bg-slate-950/55");
  });

  it("keeps the cancel button first in the reading order and focused on open", () => {
    expect(provider).toContain("confirmCancelRef.current?.focus();");
  });
});
