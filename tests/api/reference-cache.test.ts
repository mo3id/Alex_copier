import { beforeEach, describe, expect, it, vi } from "vitest";

const cache = vi.hoisted(() => ({
  unstable_cache: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  unstable_cache: cache.unstable_cache,
  revalidateTag: cache.revalidateTag,
}));

import { REFERENCE_TAGS, cachedReference, invalidateReference } from "@/lib/reference-cache";

describe("reference cache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("caches under the tag its writer invalidates", async () => {
    cache.unstable_cache.mockImplementation((load: () => Promise<unknown>) => load);
    const load = vi.fn(async () => [{ id: "c1", name: "شركة" }]);

    await cachedReference(["companies", "all"], REFERENCE_TAGS.companies, load);

    expect(cache.unstable_cache).toHaveBeenCalledTimes(1);
    const [, keyParts, options] = cache.unstable_cache.mock.calls[0];
    expect(keyParts).toEqual(["companies", "all"]);
    expect(options.tags).toEqual([REFERENCE_TAGS.companies]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("keeps a different key for a different scope, so one company's list is never another's", async () => {
    cache.unstable_cache.mockImplementation((load: () => Promise<unknown>) => load);
    await cachedReference(["companies", "cmp_1"], REFERENCE_TAGS.companies, async () => []);
    await cachedReference(["companies", "cmp_2"], REFERENCE_TAGS.companies, async () => []);
    expect(cache.unstable_cache.mock.calls[0][1]).toEqual(["companies", "cmp_1"]);
    expect(cache.unstable_cache.mock.calls[1][1]).toEqual(["companies", "cmp_2"]);
  });

  it("invalidates with the tag and Next 16's profile argument", () => {
    invalidateReference(REFERENCE_TAGS.vat);
    expect(cache.revalidateTag).toHaveBeenCalledWith(REFERENCE_TAGS.vat, "max");
  });

  it("gives every reference list its own tag", () => {
    const tags = Object.values(REFERENCE_TAGS);
    expect(new Set(tags).size).toBe(tags.length);
    expect(tags).toEqual([
      "reference:companies",
      "reference:sales-categories",
      "reference:engineers",
      "reference:vat",
    ]);
  });
});
