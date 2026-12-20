import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import cloudinary from "@/lib/cloudinary";
import { requireAuth } from "@/lib/auth-helpers";

async function POST__raw(request: Request) {
  try {
    const user = await requireAuth();
    if (!user) return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });

    const formData = await request.formData();
    const file = formData.get("file") as File;

    if (!file) {
      return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 400 });
    }

    // Any signed-in user could push any file, of any size, to the media host.
    // The endpoint is shared by the screens that attach a picture or an import
    // file, so the guard is on what a screen may attach, not on a single page:
    // images and documents only, and a size an upload form can actually hold.
    const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
    const ALLOWED_UPLOAD_TYPES = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "application/pdf",
      "text/csv",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ];
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "حجم الملف أكبر من ٥ ميجا — صغّر الملف ثم ارفعه.", code: "FILE_TOO_LARGE" },
        { status: 413 },
      );
    }
    const uploadType = (file.type || "").toLowerCase();
    if (!ALLOWED_UPLOAD_TYPES.includes(uploadType)) {
      return NextResponse.json(
        { error: "نوع الملف غير مسموح — المسموح صور (JPG/PNG/WEBP/GIF) أو PDF أو CSV أو Excel.", code: "FILE_TYPE_NOT_ALLOWED" },
        { status: 415 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());

    const result = await new Promise<{ secure_url: string }>((resolve, reject) => {
      const uploadStream = cloudinary.uploader.upload_stream(
        { folder: "alex-erp" },
        (error, result) => {
          if (error) reject(error);
          else resolve(result as { secure_url: string });
        }
      );
      uploadStream.end(buffer);
    });

    return NextResponse.json({ url: result.secure_url });
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
