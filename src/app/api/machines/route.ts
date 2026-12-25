import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { nameTooLong } from "@/lib/name-length";
import { parseDateInput } from "@/lib/date-input";
import type { Prisma } from "@/generated/prisma/client";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 100;
const MAX_EXPORT_PAGE_SIZE = 1_000;

/** The columns the machines table and its CSV export draw. */
const MACHINE_LIST_SELECT = {
  id: true,
  serialNumber: true,
  manufacturer: true,
  model: true,
  isColor: true,
  paperSize: true,
  currentStatus: true,
  purchaseDate: true,
  purchasePrice: true,
  notes: true,
  currentOwnerId: true,
  deliveryBlack: true,
  deliveryColor: true,
  isPrinter: true,
  productId: true,
  companyId: true,
  createdAt: true,
  currentOwner: { select: { id: true, name: true } },
  company: { select: { id: true, name: true, nameAr: true } },
} as const;

async function GET__raw(request?: Request) {
  try {
    const user = await requirePageAccess("machines");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    // A machine says which company owns it. Rows that still have no company are
    // not hidden from the reader who can prove the machine is his: the product's
    // company, a contract of his company, or an owner whose ledger is in his
    // company. A machine nobody can place stays visible to group-level readers,
    // who have no scope at all.
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);
    const scopeWhere = scopeCompanyId
      ? {
          OR: [
            { companyId: scopeCompanyId },
            {
              AND: [
                { companyId: null },
                {
                  OR: [
                    { product: { companyId: scopeCompanyId } },
                    { contracts: { some: { contract: { companyId: scopeCompanyId } } } },
                    { currentOwner: { ledgers: { some: { companyId: scopeCompanyId } } } },
                  ],
                },
              ],
            },
          ],
        }
      : undefined;
    const params = new URL(request?.url ?? "http://localhost/api/machines").searchParams;
    const q = (params.get("q") ?? "").trim();
    // A screen that offers "the machines of this customer" asks for that
    // customer's machines instead of the whole book.
    const owner = (params.get("owner") ?? "").trim();
    const wantsLightShape = params.get("fields")?.startsWith("id,serialNumber");
    if (wantsLightShape) {
      const requestedLimit = Number(params.get("limit"));
      const lightFilters: Prisma.MachineWhereInput[] = [
        ...(scopeWhere ? [scopeWhere] : []),
        ...(owner ? [{ currentOwnerId: owner }] : []),
        ...(q
          ? [{
              OR: [
                { serialNumber: { contains: q, mode: "insensitive" as const } },
                { model: { contains: q, mode: "insensitive" as const } },
              ],
            }]
          : []),
      ];
      // With no search and no owner the shape stays exactly what it was: the
      // scope alone. Filters are only combined into an AND when one is present.
      const lightWhere = q || owner
        ? { AND: lightFilters }
        : scopeWhere;
      const light = await prisma.machine.findMany({
        where: lightWhere,
        select: {
          id: true,
          serialNumber: true,
          model: true,
          currentStatus: true,
          // The contract screen offers the machines the chosen customer owns,
          // and it filters on this id. Without it the list was always empty and
          // contracts were saved with no machine attached. The rows are already
          // limited by the company scope above, so this adds no new reach.
          currentOwnerId: true,
        },
        orderBy: { createdAt: "desc" },
        ...(Number.isFinite(requestedLimit) && requestedLimit > 0
          ? { take: Math.min(Math.floor(requestedLimit), 500) }
          : {}),
      });
      return NextResponse.json(light);
    }
    const statusFilter = (params.get("status") ?? "").trim();
    const forExport = params.get("export") === "1";
    const wantsPagedList = forExport || params.has("page") || params.has("pageSize") || q !== "" || statusFilter !== "";

    if (!wantsPagedList) {
      const machines = await prisma.machine.findMany({
        where: scopeWhere,
        include: {
          history: true,
          meterReadings: true,
          currentOwner: true,
          product: true,
          customerLocation: true,
        },
        orderBy: { createdAt: "desc" },
      });
      return NextResponse.json(machines);
    }

    const and: Prisma.MachineWhereInput[] = [];
    // "service" is the screen's own grouping: two stored statuses shown as one.
    if (statusFilter === "service") and.push({ currentStatus: { in: ["UNDER_MAINTENANCE", "UNDER_INSPECTION"] } });
    else if (statusFilter) and.push({ currentStatus: statusFilter as Prisma.MachineWhereInput["currentStatus"] });
    if (q) {
      and.push({
        OR: [
          { serialNumber: { contains: q, mode: "insensitive" } },
          { model: { contains: q, mode: "insensitive" } },
          { manufacturer: { contains: q, mode: "insensitive" } },
          { currentOwner: { name: { contains: q, mode: "insensitive" } } },
        ],
      });
    }
    const where: Prisma.MachineWhereInput = {
      ...(scopeWhere ?? {}),
      ...(and.length ? { AND: and } : {}),
    };

    const requestedPage = Number(params.get("page"));
    const requestedSize = Number(params.get("pageSize"));
    const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.floor(requestedPage) : 1;
    const pageSize = Number.isFinite(requestedSize) && requestedSize > 0
      ? Math.min(Math.floor(requestedSize), forExport ? MAX_EXPORT_PAGE_SIZE : MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

    if (forExport) {
      const [total, items] = await Promise.all([
        prisma.machine.count({ where }),
        prisma.machine.findMany({
          where,
          select: {
            serialNumber: true, manufacturer: true, model: true, deliveryBlack: true, deliveryColor: true,
            isPrinter: true, isColor: true, currentStatus: true, purchasePrice: true, purchaseDate: true,
            currentOwner: { select: { name: true } },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
      ]);
      return NextResponse.json({ items, total, page, pageSize });
    }

    // The cards above the table count the whole book, not the current filter.
    const [total, items, all, sold, rented, inWarehouse, underMaintenance, scrapped] = await Promise.all([
      prisma.machine.count({ where }),
      prisma.machine.findMany({
        where,
        select: MACHINE_LIST_SELECT,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.machine.count({ where: scopeWhere }),
      prisma.machine.count({ where: { ...(scopeWhere ?? {}), currentStatus: "SOLD" } }),
      prisma.machine.count({ where: { ...(scopeWhere ?? {}), currentStatus: "RENTED" } }),
      prisma.machine.count({ where: { ...(scopeWhere ?? {}), currentStatus: "IN_WAREHOUSE" } }),
      prisma.machine.count({
        where: { ...(scopeWhere ?? {}), currentStatus: { in: ["UNDER_MAINTENANCE", "UNDER_INSPECTION"] } },
      }),
      prisma.machine.count({ where: { ...(scopeWhere ?? {}), currentStatus: "SCRAPPED" } }),
    ]);

    return NextResponse.json({
      items,
      total,
      page,
      pageSize,
      // Every stored status has a card, so the cards add up to the total.
      stats: { total: all, sold, rented, inWarehouse, underMaintenance, scrapped },
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {

    const actor = await requireAction("machines", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
        const body = await request.json();
    const { currentOwnerId, companyId, ...data } = body;

    // The whole body used to reach Prisma, so any column of the machine row
    // could be written from the client. The writable fields are named here and
    // anything else is refused by name.
    const unknownMachineField = rejectUnknownFields(data, [
      "serialNumber",
      "manufacturer",
      "model",
      "isColor",
      // The form sends the paper size on every save, and the update route has
      // always accepted it. Leaving it off this list made the create route
      // refuse every machine the screen tried to add, with a message the toast
      // threw away, so the accountant saw only "حدث خطأ".
      "paperSize",
      "purchaseDate",
      "purchasePrice",
      "salePrice",
      "saleDate",
      "notes",
      "deliveryBlack",
      "deliveryColor",
      "isPrinter",
      "productId",
      "customerLocationId",
    ]);
    if (unknownMachineField) {
      return NextResponse.json(unknownMachineField, { status: 400 });
    }

    // The form marks the serial required, so the server has to hold the same
    // rule: a machine without a serial cannot be told apart from another one.
    if (typeof data.serialNumber !== "string" || data.serialNumber.trim() === "") {
      return NextResponse.json(
        { error: "رقم الماكينة (السيريال) مطلوب — اكتبه قبل الحفظ", code: "SERIAL_REQUIRED" },
        { status: 400 },
      );
    }
    data.serialNumber = data.serialNumber.trim();

    // A manufacturer or model is a label on a printed sheet, not a paragraph.
    for (const [key, label] of [["manufacturer", "الماركة"], ["model", "الموديل"]] as const) {
      const tooLong = nameTooLong((data as Record<string, unknown>)[key], label, key);
      if (tooLong) return NextResponse.json(tooLong, { status: 400 });
    }

    // A price typed as text, or left as an empty string, used to reach Prisma
    // as a string and come back as a 500 with a database error. Prices are
    // numbers or nothing, and anything else is refused by name first.
    for (const key of ["purchasePrice", "salePrice"] as const) {
      if (!(key in data)) continue;
      if (data[key] == null || data[key] === "") {
        data[key] = null;
        continue;
      }
      const numeric = Number(data[key]);
      if (!Number.isFinite(numeric)) {
        return NextResponse.json(
          {
            error:
              key === "purchasePrice"
                ? "سعر الشراء لازم يكون رقمًا صحيحًا، أو سيبه فاضي"
                : "سعر البيع لازم يكون رقمًا صحيحًا، أو سيبه فاضي",
            code: "INVALID_NUMBER",
          },
          { status: 400 },
        );
      }
      data[key] = numeric;
    }

    // A date from the form is a string; Prisma wants a Date. Passing it through
    // made every machine created with a purchase date fail as a 500 (two real
    // reports on 22/12), and the screen could not tell why.
    for (const key of ["purchaseDate", "saleDate"] as const) {
      if (!(key in data)) continue;
      const parsed = parseDateInput(data[key]);
      if (!parsed.ok) {
        return NextResponse.json(
          {
            error:
              key === "purchaseDate"
                ? "تاريخ الشراء غير صالح — راجعه أو سيبه فاضي"
                : "تاريخ البيع غير صالح — راجعه أو سيبه فاضي",
            code: "INVALID_DATE",
          },
          { status: 400 },
        );
      }
      data[key] = parsed.value;
    }

    for (const key of ["deliveryBlack", "deliveryColor"] as const) {
      if (data[key] != null && data[key] !== "") data[key] = Number(data[key]);
      else if (key in data) data[key] = null;
    }

    if (currentOwnerId) {
      const owner = await prisma.customer.findUnique({ where: { id: currentOwnerId }, select: { id: true } });
      if (!owner) {
        return NextResponse.json({ error: "المالك الحالي غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
      }
    }
    if (companyId) {
      const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
      if (!company) {
        return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
      }
    }
    if (data.productId) {
      const product = await prisma.product.findUnique({ where: { id: data.productId }, select: { id: true } });
      if (!product) {
        return NextResponse.json({ error: "المنتج غير موجود", code: "PRODUCT_NOT_FOUND" }, { status: 400 });
      }
    }

    const machine = await prisma.machine.create({
      data: { ...data, currentOwnerId: currentOwnerId || null, companyId: companyId || null },
      include: {
        history: true,
        meterReadings: true,
        currentOwner: true,
        product: true,
      },
    });

    // Ownership is part of the machine's lifecycle.  Only create a history
    // event when the caller has a real company context for the event.
    if (currentOwnerId && companyId) {
      await prisma.machineOwnerHistory.create({
        data: {
          machineId: machine.id,
          transactionType: "SALE",
          customerId: currentOwnerId,
          companyId,
        },
      });
    }

    return NextResponse.json(machine, { status: 201 });
  } catch (error) {
    // A serial number is how a machine is identified on every invoice, contract
    // and workshop row, so a duplicate is a user mistake with a user answer, not
    // a 500 with an English sentence.
    if ((error as { code?: string })?.code === "P2002") {
      return NextResponse.json(
        { error: "رقم الماكينة (السيريال) مسجل بالفعل لجهاز تاني — راجع الرقم أو افتح الماكينة المسجلة", code: "SERIAL_DUPLICATE" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[machines:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
