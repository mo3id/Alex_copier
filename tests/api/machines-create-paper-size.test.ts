import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The machine form posts its whole state on every save, and that state carries
 * `paperSize`. The create route's allow-list had forgotten it, so every machine
 * the screen tried to add was refused with UNKNOWN_FIELD — the accountant saw
 * only "حدث خطأ" and no machine was saved. The update route always accepted the
 * field, which is why editing worked and adding did not.
 */

const { machine, machineOwnerHistory } = vi.hoisted(() => ({
  machine: { create: vi.fn() },
  machineOwnerHistory: { create: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { machine, machineOwnerHistory } }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(),
  requireAction: vi.fn(async () => ({ id: "accountant-1", companyId: null, role: "ACCOUNTANT" })),
  requirePageAccess: vi.fn(),
}));

import { POST } from "@/app/api/machines/route";

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/machines", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/machines accepts what the form sends", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    machine.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "machine-1",
      ...data,
    }));
  });

  it("saves a machine whose form state carries paperSize", async () => {
    const res = await post({
      serialNumber: "TEST-QA-0001",
      manufacturer: "تيست ماركة",
      model: "QA-1",
      paperSize: "A4",
      isColor: false,
      isPrinter: false,
      deliveryBlack: 100,
      deliveryColor: null,
      purchasePrice: null,
      purchaseDate: null,
      notes: "تيست",
      currentOwnerId: null,
      productId: null,
      companyId: null,
    });

    expect(res.status).toBe(201);
    const data = machine.create.mock.calls[0][0].data;
    expect(data.paperSize).toBe("A4");
    expect(data.serialNumber).toBe("TEST-QA-0001");
  });

  it("still refuses a field the route does not read", async () => {
    const res = await post({ serialNumber: "TEST-QA-0002", paperSize: "A4", inventedField: "x" });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("UNKNOWN_FIELD");
    expect(body.fields).toEqual(["inventedField"]);
    expect(machine.create).not.toHaveBeenCalled();
  });

  it("refuses a machine with no serial number", async () => {
    const res = await post({ serialNumber: "   ", paperSize: "A4" });

    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("SERIAL_REQUIRED");
    expect(machine.create).not.toHaveBeenCalled();
  });
});
