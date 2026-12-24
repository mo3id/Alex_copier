import { nextDocumentNumber } from "@/lib/document-number";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { crossCompanyResponse } from "@/lib/company-guard";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifyServiceRequestCreated } from "@/lib/notifications";
import { traceError } from "@/lib/prisma-errors";
import { engineerRequestScope } from "@/lib/engineer-scope";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";

async function GET__raw() {
  try {
    const user = await requirePageAccess("serviceRequests");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const role = (user as { role?: string }).role;
    // Engineers see only requests assigned to them (documented role scope).
    if (role === "ENGINEER") {
      const requestScope = await engineerRequestScope(user);
      const serviceRequests = await prisma.serviceRequest.findMany({
        where: requestScope,
        include: {
          customer: true,
          location: true,
          machine: true,
          engineer: true,
          problems: true,
          visits: true,
        },
        orderBy: { createdAt: "desc" },
      });
      return NextResponse.json(serviceRequests);
    }

    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const serviceRequests = await prisma.serviceRequest.findMany({
      where: scopeCompanyId ? { companyId: scopeCompanyId } : undefined,
      include: {
        customer: true,
        location: true,
        machine: true,
        engineer: true,
        problems: true,
        visits: true,
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(serviceRequests);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("serviceRequests", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    // Who may create requests is decided by the permission matrix (requireAction
    // above). A second hard-coded role list used to reject accountants, who have
    // full permissions by owner decision, with a bare "ليس لديك صلاحية لهذا الإجراء." the UI showed
    // as a generic error.

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "بيانات الطلب غير صالحة", code: "INVALID_BODY" }, { status: 400 });
    }
    const companyDeniedEarly = crossCompanyResponse(
      actor as CompanyScopedActor,
      typeof (body as { companyId?: unknown }).companyId === "string" ? String((body as { companyId?: unknown }).companyId) : null,
    );
    if (companyDeniedEarly) return companyDeniedEarly;
    const { problems, ...rawData } = body as Record<string, unknown> & { problems?: unknown };
    // Whitelist the columns a client may set (never spread the raw body into Prisma).
    const str = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
    const data = {
      customerId: rawData.customerId as string,
      description: rawData.description as string,
      priority: str(rawData.priority),
      locationId: str(rawData.locationId),
      machineId: str(rawData.machineId),
      engineerId: str(rawData.engineerId),
      companyId: str(rawData.companyId),
    };

    const customerId = typeof data.customerId === "string" ? data.customerId : "";
    if (!customerId || !data.description || String(data.description).trim() === "") {
      return NextResponse.json({ error: "العميل ووصف المشكلة مطلوبان", code: "REQUEST_FIELDS_REQUIRED" }, { status: 400 });
    }
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
    }
    if (data.priority && !["NORMAL", "IMPORTANT", "URGENT", "EMERGENCY"].includes(data.priority)) {
      return NextResponse.json({ error: "قيمة الأولوية غير صالحة", code: "INVALID_PRIORITY" }, { status: 400 });
    }
    if (data.machineId) {
      const machine = await prisma.machine.findUnique({ where: { id: data.machineId }, select: { id: true } });
      if (!machine) {
        return NextResponse.json({ error: "الجهاز غير موجود", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
    }
    if (data.locationId) {
      const location = await prisma.customerLocation.findUnique({ where: { id: data.locationId }, select: { id: true } });
      if (!location) {
        return NextResponse.json({ error: "الموقع غير موجود", code: "LOCATION_NOT_FOUND" }, { status: 400 });
      }
    }
    if (data.engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: data.engineerId }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }

    // Sequential SR-YYYY-NNNNNN. Older time-based numbers stay as they are.
    const requestNumber = await auditTransaction((tx) => nextDocumentNumber(tx, "SERVICE_REQUEST"));

    // Requests belong to a company; default to the actor's company.
    let companyId: string | null =
      typeof data.companyId === "string" && data.companyId !== "" ? data.companyId : null;
    if (!companyId) {
      // The request form has no company field, so use the customer's own company
      // (latest contract, else latest sale) before falling back to the actor's.
      const [lastContract, lastSale] = await Promise.all([
        prisma.contract.findFirst({ where: { customerId }, orderBy: { createdAt: "desc" }, select: { companyId: true } }),
        prisma.salesOrder.findFirst({ where: { customerId }, orderBy: { orderDate: "desc" }, select: { companyId: true } }),
      ]);
      companyId = lastContract?.companyId ?? lastSale?.companyId ?? null;
    }
    if (!companyId) {
      companyId = (actor as { companyId?: string | null }).companyId ?? null;
    }
    if (!companyId) {
      const firstCompany = await prisma.company.findFirst({ select: { id: true } });
      companyId = firstCompany?.id ?? null;
    }
    if (!companyId) {
      return NextResponse.json({ error: "لا توجد شركة مرتبطة بالطلب", code: "COMPANY_REQUIRED" }, { status: 400 });
    }

    const serviceRequest = await prisma.serviceRequest.create({
      data: {
        customerId,
        description: String(data.description).trim(),
        ...(data.priority && { priority: data.priority as "NORMAL" | "IMPORTANT" | "URGENT" | "EMERGENCY" }),
        ...(data.locationId && { locationId: data.locationId }),
        ...(data.machineId && { machineId: data.machineId }),
        ...(data.engineerId && { engineerId: data.engineerId }),
        companyId,
        requestNumber,
        ...(Array.isArray(problems) && problems.length > 0 && {
          problems: {
            create: problems.map((p: { description: string }) => ({
              description: p.description,
            })),
          },
        }),
      },
      include: {
        customer: true,
        location: true,
        machine: true,
        engineer: true,
        problems: true,
      },
    });

    // An open request means the machine is being worked on, not sitting in the
    // warehouse: the machine list, the workshop filter and the dashboard all
    // read this status. Only a machine that is still in the warehouse moves; a
    // sold, rented, scrapped or already-in-service machine keeps its status.
    if (data.machineId) {
      await prisma.machine.updateMany({
        where: { id: data.machineId, currentStatus: "IN_WAREHOUSE" },
        data: { currentStatus: "UNDER_MAINTENANCE" },
      });
    }

    // Business event: maintenance managers (+GM) must know a new request arrived.
    void notifyServiceRequestCreated({
      requestId: serviceRequest.id,
      requestNumber: serviceRequest.requestNumber,
      priority: serviceRequest.priority,
      customerName: serviceRequest.customer?.name,
      actorId: actor.id,
    }).catch(() => undefined);

    return NextResponse.json(serviceRequest, { status: 201 });
  } catch (error) {
    const status = traceError("[service-requests:POST] create failed", error);
    return NextResponse.json({ error: "تعذر حفظ طلب الخدمة، راجع البيانات وحاول مرة أخرى", code: "SERVICE_REQUEST_CREATE_FAILED" }, { status });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
