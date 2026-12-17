import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import { createConfirmGate } from "@/lib/confirm-gate";

/**
 * The rule that broke in production: a submit handler awaits a confirmation,
 * the confirmation is never answered, and the handler never resumes. These
 * tests pin the gate's contract, because every confirmation in the app now
 * goes through it.
 */
describe("confirm gate", () => {
  it("answers a question with what the user chose", async () => {
    const gate = createConfirmGate<string>();
    const answer = gate.ask("delete?");
    expect(gate.pendingCount()).toBe(1);
    expect(gate.current()).toBe("delete?");
    gate.answer(true);
    await expect(answer).resolves.toBe(true);
    expect(gate.pendingCount()).toBe(0);
    expect(gate.current()).toBeNull();
  });

  it("settles false when the user cancels, closes it or presses escape", async () => {
    for (const close of ["cancel", "backdrop", "escape"]) {
      const gate = createConfirmGate<string>();
      const answer = gate.ask(close);
      gate.answer(false);
      await expect(answer).resolves.toBe(false);
    }
  });

  it("never settles the same question twice", async () => {
    const gate = createConfirmGate<string>();
    const answer = gate.ask("once");
    const spy = vi.fn();
    void answer.then(spy);
    gate.answer(true);
    gate.answer(false);
    gate.abandon();
    await answer;
    await Promise.resolve();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(true);
  });

  it("frees the previous caller when a newer question supersedes it", async () => {
    const gate = createConfirmGate<string>();
    const first = gate.ask("first");
    const second = gate.ask("second");
    await expect(first).resolves.toBe(false);
    expect(gate.current()).toBe("second");
    gate.answer(true);
    await expect(second).resolves.toBe(true);
  });

  it("frees every caller when the dialog unmounts", async () => {
    const gate = createConfirmGate<string>();
    const answer = gate.ask("unmounted");
    gate.abandon();
    await expect(answer).resolves.toBe(false);
    expect(gate.pendingCount()).toBe(0);
  });

  it("keeps working after an abandoned question", async () => {
    const gate = createConfirmGate<string>();
    gate.abandon();
    const answer = gate.ask("again");
    gate.answer(true);
    await expect(answer).resolves.toBe(true);
  });

  it("tells subscribers when a question opens and when it is answered", () => {
    const gate = createConfirmGate<string>();
    const seen = vi.fn();
    const unsubscribe = gate.subscribe(seen);
    gate.ask("q");
    gate.answer(true);
    expect(seen).toHaveBeenCalledTimes(2);
    unsubscribe();
    gate.ask("quiet");
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it("settles a question that also asks for a reason with the same guarantees", async () => {
    type Result = { confirmed: boolean; reason: string };
    const gate = createConfirmGate<string, Result>({ confirmed: false, reason: "" });
    const answered = gate.ask("why");
    gate.answer({ confirmed: true, reason: "سبب مكتوب" });
    await expect(answered).resolves.toEqual({ confirmed: true, reason: "سبب مكتوب" });

    const abandoned = gate.ask("unmounted");
    gate.abandon();
    await expect(abandoned).resolves.toEqual({ confirmed: false, reason: "" });
  });

  it("is the only confirmation implementation in the app", () => {
    // A second promise-based confirm would reintroduce the hang the gate
    // exists to prevent, so the source scan fails if one appears.
    const root = path.resolve(__dirname, "../../src");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(entry)) continue;
        if (full.endsWith(path.join("lib", "confirm-gate.ts"))) continue;
        const source = readFileSync(full, "utf8");
        if (/new Promise<boolean>\(\s*\(resolve\)/.test(source) && /setConfirm/i.test(source)) {
          offenders.push(path.relative(root, full));
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });
});
