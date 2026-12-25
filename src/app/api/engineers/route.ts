import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { ownEngineerId } from "@/lib/engineer-scope";
import { checkEgyptPhone, normalizePhone, PHONE_ERROR_AR } from "@/lib/phone";
import { REFERENCE_TAGS, invalidateReference } from "@/lib/reference-cache";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { sealCredential } from "@/lib/credentials";

const OPEN_STATUSES = ["NEW", "ASSIGNED", "VISITED", "REASSIGNED"];

async function GET__raw() {
  try {
    const actor = await requirePageAccess("engineers");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    // An engineer sees their own row only; the list leaks other engineers'
    // customer counts and the login email behind each one.
    const selfId =
      (actor as { role?: string }).role === "ENGINEER"
        ? await ownEngineerId((actor as { id?: string }).id)
        : null;
    if ((actor as { role?: string }).role === "ENGINEER" && !selfId) {
      return NextResponse.json({ engineers: [] });
    }

    const engineers = await prisma.engineer.findMany({
      where: selfId ? { id: selfId } : undefined,
      include: {
        areas: true,
        skills: true,
        user: { select: { id: true, name: true, phone: true } },
        serviceRequests: { select: { id: true, status: true } },
        _count: { select: { customers: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(
      engineers.map((e) => ({
        ...e,
        openAssignedCount: e.serviceRequests.filter((r) => OPEN_STATUSES.includes(r.status)).length,
        assignedCustomersCount: e._count.customers,
        serviceRequests: undefined,
        _count: undefined,
      })),
    );
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("engineers", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();
    const { areas, skills, ...data } = body;

    // Every field of the engineer row used to be writable from the client.
    // The writable ones are named here; anything else is refused by name.
    const unknownEngineerField = rejectUnknownFields(data, [
      "name",
      "phone",
      "email",
      "nationalId",
      "baseSalary",
      "transportAllowance",
      "commissionRate",
      "isActive",
      "userId",
      "accountPhone",
      "accountPassword",
    ]);
    if (unknownEngineerField) {
      return NextResponse.json(unknownEngineerField, { status: 400 });
    }

    if (!data.name || String(data.name).trim() === "") {
      return NextResponse.json({ error: "اسم المهندس مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    // Business rule: every engineer owns a login account. Either link an
    // existing ENGINEER user, or create the account inline.
    const name = String(data.name).trim();
    const linkUserId =
      typeof data.userId === "string" && data.userId !== "" ? data.userId : null;
    const explicitAccountPhone =
      typeof data.accountPhone === "string" ? data.accountPhone.trim() : "";
    const accountPassword = typeof data.accountPassword === "string" ? data.accountPassword : "";
    const wantsAccount = Boolean(explicitAccountPhone || accountPassword);
    let accountPhone = wantsAccount
      ? normalizePhone(explicitAccountPhone || (typeof data.phone === "string" ? data.phone : ""))
      : "";

    if (linkUserId && wantsAccount) {
      return NextResponse.json(
        { error: "اختر إما ربط حساب موجود أو إنشاء حساب جديد — لا الاثنين معًا", code: "ACCOUNT_CHOICE_CONFLICT" },
        { status: 400 },
      );
    }

    let userId: string | null = null;
    let createAccount = false;
    if (linkUserId) {
      const linkedUser = await prisma.user.findUnique({ where: { id: linkUserId }, select: { id: true, role: true } });
      if (!linkedUser) return NextResponse.json({ error: "المستخدم غير موجود", code: "USER_NOT_FOUND" }, { status: 400 });
      if (linkedUser.role !== "ENGINEER") {
        return NextResponse.json({ error: "الحساب المرتبط يجب أن يكون بدور مهندس", code: "LINKED_USER_MUST_BE_ENGINEER" }, { status: 400 });
      }
      const taken = await prisma.engineer.findUnique({ where: { userId: linkedUser.id } });
      if (taken) return NextResponse.json({ error: "هذا الحساب مرتبط بمهندس آخر", code: "ACCOUNT_ALREADY_LINKED" }, { status: 409 });
      userId = linkedUser.id;
    } else if (wantsAccount) {
      // A login account is optional: the dialog can create the engineer with a
      // password, link an existing user, or record the engineer with no login
      // at all. What is not allowed is a half-filled account — a password with
      // no phone to sign in with.
      if (!accountPassword) {
        return NextResponse.json(
          {
            error: "أدخل كلمة مرور لإنشاء حساب دخول للمهندس، أو اترك بيانات الحساب فارغة",
            code: "ACCOUNT_FIELDS_REQUIRED",
            field: "accountPassword",
          },
          { status: 400 },
        );
      }
      if (!accountPhone) {
        return NextResponse.json(
          { error: "رقم تليفون الحساب مطلوب لإنشاء حساب الدخول", code: "ACCOUNT_PHONE_REQUIRED", field: "accountPhone" },
          { status: 400 },
        );
      }
      const accountPhoneCheck = checkEgyptPhone(accountPhone);
      if (!accountPhoneCheck.ok) {
        return NextResponse.json({ error: PHONE_ERROR_AR, code: "INVALID_PHONE", field: "accountPhone" }, { status: 400 });
      }
      // Stored the local way, whatever form it arrived in.
      accountPhone = accountPhoneCheck.value;
      if (accountPassword.length < 6) {
        return NextResponse.json(
          { error: "كلمة المرور يجب أن تكون 6 أحرف على الأقل", code: "PASSWORD_TOO_SHORT", field: "accountPassword" },
          { status: 400 },
        );
      }
      const phoneTaken = await prisma.user.findUnique({ where: { phone: accountPhone }, select: { id: true } });
      if (phoneTaken) {
        return NextResponse.json({ error: "رقم التليفون مستخدم بالفعل", code: "DUPLICATE_PHONE", field: "accountPhone" }, { status: 409 });
      }
      createAccount = true;
    }

    const passwordHash = createAccount ? await hash(accountPassword, 10) : null;

    delete data.userId;
    delete data.accountPhone;
    delete data.accountPassword;

    // Engineer + account are created atomically so no engineer ever exists
    // without a login.
    const engineer = await auditTransaction(async (tx) => {
      let linkedId = userId;
      if (createAccount) {
        const account = await tx.user.create({
          data: {
            name,
            phone: accountPhone,
            passwordHash: passwordHash as string,
            // The readable copy the users screen reveals. Without it the
            // accountant cannot tell the engineer his password: the eye was
            // there for accounts made on the users screen and missing for the
            // logins made here, for the same kind of account.
            displayPassword: sealCredential(accountPassword),
            role: "ENGINEER",
          },
          select: { id: true },
        });
        linkedId = account.id;
      }
      return tx.engineer.create({
        data: {
          ...data,
          name,
          userId: linkedId,
          ...(Array.isArray(areas) && areas.length > 0 && {
            areas: {
              create: areas
                .map((a: string | { areaName?: string; isDefault?: boolean }) =>
                  typeof a === "string"
                    ? { areaName: a.trim(), isDefault: true }
                    : { areaName: String(a?.areaName ?? "").trim(), isDefault: a?.isDefault ?? true },
                )
                .filter((a) => a.areaName.length > 0),
            },
          }),
          ...(skills && {
            skills: {
              create: skills.map((s: { modelType: string; skillLevel?: number }) => ({
                modelType: s.modelType,
                skillLevel: s.skillLevel ?? 1,
              })),
            },
          }),
        },
        include: {
          areas: true,
          skills: true,
          user: { select: { id: true, name: true, phone: true } },
        },
      });
    });
    invalidateReference(REFERENCE_TAGS.engineers);
    return NextResponse.json(engineer, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
