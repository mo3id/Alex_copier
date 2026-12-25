// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { printHtmlDocument } from "@/lib/print-document";

/**
 * A printed sheet must open at an address, not a blob:. A blob has no page a
 * person can reopen, bookmark or send; the document is left in sessionStorage
 * and /print/view/<key> serves it as an ordinary tab.
 */
describe("printHtmlDocument opens a real page", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("stores the sheet and opens /print/view/<key>", async () => {
    const open = vi.fn(() => ({}) as Window);
    vi.stubGlobal("open", open);
    await printHtmlDocument("<html><body><p>ورقة</p></body></html>", "قيد");
    expect(open).toHaveBeenCalledTimes(1);
    const url = String(open.mock.calls[0]?.[0] ?? "");
    expect(url.startsWith("/print/view/")).toBe(true);
    const key = url.replace("/print/view/", "");
    expect(window.sessionStorage.getItem(key)).toContain("ورقة");
    vi.unstubAllGlobals();
  });
});
