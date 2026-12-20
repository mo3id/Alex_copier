import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isDataResetEnabled } from "@/lib/data-reset";

/**
 * `/api/dev/reset-transactions` was intentionally removed in favour of the
 * confirmation-gated `/api/companies/[id]/reset-transactions` and `/api/data-reset`
 * routes. This test ensures the legacy dev wipe route never returns by accident
 * and that `isDataResetEnabled` stays dark in production without explicit opt-in.
 */
describe("legacy /api/dev/reset-transactions removal", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not expose the legacy /api/dev/reset-transactions route file", () => {
    const legacyRoute = path.join(process.cwd(), "src", "app", "api", "dev", "reset-transactions", "route.ts");
    expect(fs.existsSync(legacyRoute)).toBe(false);
  });

  it("keeps full data reset disabled in production without ENABLE_DATA_RESET=1", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENABLE_DATA_RESET", "");
    expect(isDataResetEnabled()).toBe(false);

    vi.stubEnv("ENABLE_DATA_RESET", "1");
    expect(isDataResetEnabled()).toBe(true);
  });
});
