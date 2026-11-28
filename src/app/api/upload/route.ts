import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  ApiError,
  authenticate,
  errorResponse,
  requirePermission,
} from "@/lib/server";
import { archiveMedia } from "@/lib/archive";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const { user, profile } = await authenticate(request);
    if (
      profile.role !== "admin" &&
      !profile.permissions.add &&
      !profile.permissions.payment
    )
      throw new ApiError("لا توجد صلاحية لرفع المرفقات", 403);
    if (Number(request.headers.get("content-length") || 0) > 2300000)
      throw new ApiError("الصورة تتجاوز 2 ميجابايت", 413);
    const form = await request.formData();
    const file = form.get("file");
    const caption = String(
      form.get("caption") || "صورة مرفقة · نظام أسوم",
    ).slice(0, 900);
    if (
      !(file instanceof File) ||
      file.type !== "image/jpeg" ||
      file.size > 2097152 ||
      file.size < 4
    )
      throw new ApiError("يُسمح بصورة JPEG مضغوطة حتى 2 ميجابايت");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
      throw new ApiError("ملف الصورة غير صالح");
    const path = `${user.id}/${randomUUID()}.jpg`;
    const admin = adminClient();
    const { error } = await admin.storage
      .from("sales-media")
      .upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error)
      throw new ApiError(
        "تعذر رفع الصورة إلى التخزين. تحققي من إنشاء الحاوية الخاصة.",
      );
    const { error: queueError } = await admin
      .from("media_archive")
      .insert({
        path,
        caption: `${caption}\nبواسطة: ${profile.name}\nمرجع المرفق: ${path}`,
      });
    if (queueError) {
      await admin.storage.from("sales-media").remove([path]);
      throw new ApiError("تعذر توثيق أرشفة المرفق. لم يتم حفظ الصورة.");
    }
    const archived = await archiveMedia(
      path,
      `${caption}\nبواسطة: ${profile.name}`,
    );
    return NextResponse.json({
      path,
      archived,
      ...(!archived
        ? {
            warning:
              "تم رفع الصورة. أرشفة تليجرام في قائمة الانتظار حتى تهيئة الاتصال أو إعادة المحاولة.",
          }
        : {}),
    });
  } catch (error) {
    return errorResponse(error);
  }
}
