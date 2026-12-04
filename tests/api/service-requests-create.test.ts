import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    requireAction: vi.fn(),
  requireAuth: vi.fn(),
  prisma: {
    customer: { findUnique: vi.fn() },
    company: { findFirst: vi.fn() },
    machine: { findUnique: vi.fn() },
    customerLocation: { findUnique: vi.fn() },
    engineer: { findUnique: vi.fn() },
    serviceRequest: { create: vi.fn() },
    systemSetting: { findUnique: vi.fn().mockResolvedValue({ notificationsEnabled: false }) },
  },
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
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
vi.mock("@/lib/api-errors", () => ({ withApiErrors: (handler: (...args: never[]) => unknown) => handler }));
vi.mock("@/lib/engineer-scope", () => ({ engineerRequestScope: vi.fn() }));

import { POST } from "@/app/api/service-requests/route";

describe("service request creation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: "co1" });
    mocks.prisma.customer.findUnique.mockResolvedValue({ id: "cu1" });
    mocks.prisma.serviceRequest.create.mockResolvedValue({ id: "sr1" });
  });

  it("returns a validation error instead of creating a request without a customer or description", async () => {
    const response = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cu1", description: " " }),
    }));
    expect(response.status).toBe(400);
    expect(mocks.prisma.serviceRequest.create).not.toHaveBeenCalled();
  });

  it("creates a request when the required fields are present", async () => {
    const response = await POST(new Request("http://localhost/api/service-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cu1", description: "No power" }),
    }));
    expect(response.status).toBe(201);
    expect(mocks.prisma.serviceRequest.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ customerId: "cu1", description: "No power", companyId: "co1" }),
    }));
  });
});
