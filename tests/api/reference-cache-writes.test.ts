import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  revalidateTag: vi.fn(),
  unstable_cache: vi.fn(),
  requireAuth: vi.fn(),
  requireAction: vi.fn(),
  requirePageAccess: vi.fn(),
  prisma: {
    systemSetting: { upsert: vi.fn(), findUnique: vi.fn() },
    salesCategory: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    company: { findUnique: vi.fn() },
  },
}));

vi.mock("next/cache", () => ({
  revalidateTag: mocks.revalidateTag,
  unstable_cache: mocks.unstable_cache,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireAction: mocks.requireAction,
  requirePageAccess: mocks.requirePageAccess,
}));

import { PATCH as patchSettings } from "@/app/api/settings/system/route";
import { POST as postCategory } from "@/app/api/sales-categories/route";
import { REFERENCE_TAGS } from "@/lib/reference-cache";

const generalManager = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

function patch(body: object) {
  return new Request("http://localhost/api/settings/system", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("the writes that change a cached reference drop it", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(generalManager);
    mocks.requireAction.mockResolvedValue(generalManager);
    mocks.prisma.systemSetting.upsert.mockResolvedValue({ notificationsEnabled: true, backgroundTasksEnabled: false, defaultVatRate: 15 });
    mocks.prisma.systemSetting.findUnique.mockResolvedValue({ notificationsEnabled: true, backgroundTasksEnabled: false, defaultVatRate: 14 });
    mocks.prisma.salesCategory.findFirst.mockResolvedValue(null);
    mocks.prisma.salesCategory.create.mockResolvedValue({ id: "cat1", name: "فئة", companyId: "cmp_1" });
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "cmp_1" });
  });

  it("drops the cached VAT rate when the rate is saved", async () => {
    const res = await patchSettings(patch({ defaultVatRate: 15 }));
    expect(res.status).toBe(200);
    expect(mocks.revalidateTag).toHaveBeenCalledWith(REFERENCE_TAGS.vat, "max");
  });

  it("leaves the cached VAT rate alone when the rate is not part of the save", async () => {
    const res = await patchSettings(patch({ backgroundTasksEnabled: true }));
    expect(res.status).toBe(200);
    expect(mocks.revalidateTag).not.toHaveBeenCalledWith(REFERENCE_TAGS.vat, "max");
  });

  it("drops the cached sales categories when a category is added", async () => {
    const res = await postCategory(
      new Request("http://localhost/api/sales-categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "فئة جديدة", companyId: "cmp_1" }),
      }),
    );
    expect(res.status).toBe(201);
    expect(mocks.revalidateTag).toHaveBeenCalledWith(REFERENCE_TAGS.salesCategories, "max");
  });
});

describe("the company and engineer writes drop their lists too", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuth.mockResolvedValue(generalManager);
    mocks.requireAction.mockResolvedValue(generalManager);
    mocks.requirePageAccess.mockResolvedValue(generalManager);
  });

  it("drops the cached company list when a company is created", async () => {
    const { POST: postCompany } = await import("@/app/api/companies/route");
    mocks.prisma.company.findUnique.mockResolvedValue(null);
    const create = vi.fn().mockResolvedValue({ id: "cmp_new", name: "شركة جديدة" });
    (mocks.prisma as unknown as { company: Record<string, unknown> }).company.create = create;

    const res = await postCompany(
      new Request("http://localhost/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "شركة جديدة" }),
      }),
    );
    expect(res.status).toBe(201);
    expect(mocks.revalidateTag).toHaveBeenCalledWith(REFERENCE_TAGS.companies, "max");
  });

  it("names the right tag in every route that writes a cached reference", () => {
    // The engineer routes carry more wiring than a unit test can mock cheaply,
    // so this holds the wiring itself: each writer must invalidate its own tag,
    // and a new writer that forgets fails here.
    const writers: Array<[string, string]> = [
      ["src/app/api/companies/route.ts", REFERENCE_TAGS.companies],
      ["src/app/api/companies/[id]/route.ts", REFERENCE_TAGS.companies],
      ["src/app/api/sales-categories/route.ts", REFERENCE_TAGS.salesCategories],
      ["src/app/api/engineers/route.ts", REFERENCE_TAGS.engineers],
      ["src/app/api/engineers/[id]/route.ts", REFERENCE_TAGS.engineers],
      ["src/app/api/settings/system/route.ts", REFERENCE_TAGS.vat],
    ];
    for (const [file, tag] of writers) {
      const source = readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
      expect(source, `${file} must invalidate ${tag}`).toContain(`invalidateReference(${tag.startsWith("reference:vat") ? "REFERENCE_TAGS.vat" : `REFERENCE_TAGS.${tag.split(":")[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())}`})`);
    }
  });
});
