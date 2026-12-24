import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction, requirePageAccess } from "@/lib/auth-helpers";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";

// Which machines a spare part fits.
//
// The compatibility table existed and the report read it, but nothing in the app
// could ever write a row — so the report showed 413 spare parts and zero
// compatible machines for all of them. This is the missing write path: the
// product dialog lists the machine products and saves the set here.

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await requirePageAccess("products");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { id } = await params;
  const product = await prisma.product.findUnique({ where: { id }, select: { id: true, companyId: true } });
  if (!product) {
    return NextResponse.json({ error: "الصنف غير موجود", code: "PRODUCT_NOT_FOUND" }, { status: 404 });
  }
    const foreignProduct = crossCompanyResponse(user as CompanyScopedActor, product.companyId);
    if (foreignProduct) return foreignProduct;

  const rows = await prisma.sparePartCompatibility.findMany({
    where: { sparePartId: id },
    select: { machineModelId: true },
  });
  return NextResponse.json({ machineModelIds: rows.map((row) => row.machineModelId) });
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireAction("products", "edit");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const raw = Array.isArray(body?.machineModelIds) ? body.machineModelIds : null;
  if (!raw) {
    return NextResponse.json(
      { error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "MACHINE_MODELS_REQUIRED" },
      { status: 400 },
    );
  }
  const machineModelIds: string[] = [
    ...new Set(
      (raw as unknown[]).filter((value): value is string => typeof value === "string" && value.length > 0),
    ),
  ];

  const sparePart = await prisma.product.findUnique({
    where: { id },
    select: { id: true, productType: true, companyId: true },
  });
  if (!sparePart) {
    return NextResponse.json({ error: "المنتج غير موجود", code: "NOT_FOUND" }, { status: 404 });
  }
  const foreignProduct = crossCompanyResponse(actor as CompanyScopedActor, sparePart.companyId);
  if (foreignProduct) return foreignProduct;

  // Only machine products can be listed as compatible machines.
  if (machineModelIds.length) {
    const machines = await prisma.product.findMany({
      where: { id: { in: machineModelIds }, productType: "MACHINE" },
      select: { id: true },
    });
    const valid = new Set(machines.map((machine) => machine.id));
    const unknown = machineModelIds.filter((machineId) => !valid.has(machineId));
    if (unknown.length) {
      return NextResponse.json(
        { error: "بعض الأجهزة المختارة غير موجودة أو ليست أجهزة", code: "INVALID_MACHINE_MODEL", invalid: unknown },
        { status: 400 },
      );
    }
  }

  await auditTransaction(async (tx) => {
    await tx.sparePartCompatibility.deleteMany({ where: { sparePartId: id } });
    if (machineModelIds.length) {
      await tx.sparePartCompatibility.createMany({
        data: machineModelIds.map((machineModelId: string) => ({ sparePartId: id, machineModelId })),
      });
    }
  });

  return NextResponse.json({ machineModelIds });
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
