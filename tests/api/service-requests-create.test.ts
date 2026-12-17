import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  prisma: {
    $transaction: (fn: (tx: unknown) => unknown) => fn({}),
    customer: { findUnique: vi.fn() },
    company: { findFirst: vi.fn() },
    machine: { findUnique: vi.fn() },
    customerLocation: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn() },
    contract: { findFirst: vi.fn().mockResolvedValue(null) },
    salesOrder: { findFirst: vi.fn().mockResolvedValue(null) },
    serviceRequest: { create: vi.fn() },
    systemSetting: { findUnique: vi.fn().mockResolvedValue({ notificationsEnabled: false }) },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/document-number", () => ({ nextDocumentNumber: vi.fn().mockResolvedValue("SR-2026-000001") }));
vi.mock("@/lib/notifications", () => ({
  notifyServiceRequestCreated: vi.fn().mockResolvedValue([]),
  getNotificationsEnabled: vi.fn().mockResolvedValue(false),
  createNotificationsForUsers: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/lib/background-tasks", () => ({ getBackgroundTasksEnabled: vi.fn().mockReturnValue(false) }));
vi.mock("@/lib/notification-recipients", () => ({
  getServiceManagementRecipients: vi.fn().mockResolvedValue([]),
  getEngineerUserId: vi.fn(),
  getFinanceVerificationRecipients: vi.fn(),
  getInventoryRecipients: vi.fn(),
  getContractRecipients: vi.fn(),
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (handler: (...args: never[]) => unknown) => handler,
  // The shared guard answer: the tests care about the status and the code.
  authFailure: (authed: unknown) =>
    Response.json({ code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 }),
}));
vi.mock("@/lib/engineer-scope", () => ({ engineerRequestScope: vi.fn() }));

import { POST } from "@/app/api/service-requests/route";

describe("service request creation (Task 2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.contract.findFirst.mockResolvedValue(null);
    mocks.prisma.salesOrder.findFirst.mockResolvedValue(null);
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: "co1" });
    mocks.prisma.customer.findUnique.mockResolvedValue({ id: "cu1" });
    mocks.prisma.serviceRequest.create.mockResolvedValue({ id: "sr1" });
  });

  it.each(["ACCOUNTANT", "COMPANY_MANAGER", "SALES_EMPLOYEE"] as const)(
    "allows %s role when requireAction grants access and returns 201",
    async (role) => {
      mocks.requireAction.mockResolvedValue({ id: `u-${role}`, role, companyId: "co1" });
      const response = await POST(new Request("http://localhost/api/service-requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerId: "cu1", description: "test service request" }),
      }));
      expect(response.status).toBe(201);
      expect(mocks.requireAction).toHaveBeenCalledWith("serviceRequests", "add");
      expect(mocks.prisma.serviceRequest.create).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ customerId: "cu1", description: "test service request", companyId: "co1" }),
      }));
    },
  );

  it("returns 403 FORBIDDEN when actor lacks permission and 401 UNAUTHORIZED when anonymous", async () => {
    mocks.requireAction.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue({ id: "u2", role: "ENGINEER" });
    const forbidden = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cu1", description: "No power" }),
    }));
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ code: "FORBIDDEN" });

    mocks.requireAuth.mockResolvedValue(null);
    const unauth = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cu1", description: "No power" }),
    }));
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("returns real error codes for invalid payloads", async () => {
    const missingFields = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cu1", description: " " }),
    }));
    expect(missingFields.status).toBe(400);
    expect(await missingFields.json()).toMatchObject({ code: "REQUEST_FIELDS_REQUIRED" });

    const invalidPriority = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cu1", description: "Paper jam", priority: "HIGHEST" }),
    }));
    expect(invalidPriority.status).toBe(400);
    expect(await invalidPriority.json()).toMatchObject({ code: "INVALID_PRIORITY" });

    mocks.prisma.customer.findUnique.mockResolvedValue(null);
    const missingCustomer = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "missing-cu", description: "Paper jam" }),
    }));
    expect(missingCustomer.status).toBe(400);
    expect(await missingCustomer.json()).toMatchObject({ code: "CUSTOMER_NOT_FOUND" });

    expect(mocks.prisma.serviceRequest.create).not.toHaveBeenCalled();
  });
});

describe("service request company from customer (QA7 T7)", () => {
  it("uses the company of the customer's latest sale when none is given", async () => {
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: "co1" });
    mocks.prisma.customer.findUnique.mockResolvedValue({ id: "cu1" });
    mocks.prisma.contract.findFirst.mockResolvedValue(null);
    mocks.prisma.salesOrder.findFirst.mockResolvedValue({ companyId: "co-retail" });
    mocks.prisma.serviceRequest.create.mockResolvedValue({ id: "sr1" });
    await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ customerId: "cu1", description: "d" }) }));
    expect(mocks.prisma.serviceRequest.create.mock.calls[0][0].data.companyId).toBe("co-retail");
  });
});
