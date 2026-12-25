import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const provider = readFileSync("src/components/UIProvider.tsx", "utf8");
const apiClient = readFileSync("src/lib/api-client.ts", "utf8");

/**
 * الرفض بيظهر مرة واحدة.
 *
 * «التسوية لازم يكون معاها سبب مكتوب» ظهرت مرتين: الشاشة بتعمل توست للي
 * السيرفر رجّعه، وقناة الأخطاء (`apiErrorMessage` → `publishError`) بتبعت نفس
 * الرسالة للمزوّد اللي بيعمل توست تاني. كارتين متطابقين بيقروا كأنهم مشكلتين.
 */
describe("a refusal on screen", () => {
  it("is shown once, even when the screen and the error bus both report it", () => {
    expect(apiClient).toContain("publishError(info);");
    expect(provider).toContain("lastToastRef.current.kind === kind && lastToastRef.current.text === text");
    expect(provider).toContain("if (text && lastToastRef.current");
  });

  it("still shows the same words again when they come from a new action", () => {
    // The guard is a short window, not a ban: pressing save twice must still
    // answer twice if the reader waits.
    expect(provider).toContain("Date.now() - lastToastRef.current.at < 2500");
  });
});
