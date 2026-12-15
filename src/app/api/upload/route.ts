import { readBoundedResponse } from "@/lib/server/bounded-response";
import { decodeRasterPreview } from "@/lib/server/raster-image";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  ApiError,
  authenticate,
  databaseError,
  errorResponse,
  rateLimit,
} from "@/lib/server";
import { readTelegramSettings } from "@/lib/telegram-settings";
import { telegramRequest, confirmedDocument } from "@/lib/telegram-client";
import { verifyTelegramDocument } from "@/lib/telegram-file-verification";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const { user, profile } = await authenticate(request);
    if (
      profile.role !== "admin" &&
      !profile.permissions.workAdmin &&
      !profile.permissions.add &&
      !profile.permissions.payment
    )
      throw new ApiError("لا توجد صلاحية لرفع المرفقات", 403);
    if (Number(request.headers.get("content-length") || 0) > 2300000)
      throw new ApiError("الصورة تتجاوز 2 ميجابايت", 413);
    await rateLimit(request, "private-image-upload", 30, 60, user.id);
    if (!request.body) throw new ApiError("ملف الصورة غير صالح");
    let multipart: Buffer;
    try {
      multipart = await readBoundedResponse(
        new Response(request.body, { headers: request.headers }),
        2300000,
        15000,
      );
    } catch {
      throw new ApiError("تعذر قراءة الصورة أو تجاوزت الحجم المسموح", 413);
    }
    const form = await new Response(new Uint8Array(multipart), {
      headers: { "Content-Type": request.headers.get("content-type") || "" },
    }).formData();
    const file = form.get("file");
    const invoice = form.get("purpose") === "invoice";
    const orderId = String(form.get("orderId") || "");
    const caption = String(
      form.get("caption") || "صورة مرفقة · ASOOM WORLDS",
    ).slice(0, 900);
    if (
      !(file instanceof File) ||
      file.type !== (invoice ? "image/png" : "image/jpeg") ||
      file.size > 2097152 ||
      file.size < 4
    )
      throw new ApiError(
        invoice
          ? "يُسمح بفاتورة PNG حتى 2 ميجابايت"
          : "يُسمح بصورة JPEG مضغوطة حتى 2 ميجابايت",
      );
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (
      invoice
        ? ![137, 80, 78, 71, 13, 10, 26, 10].every(
            (value, i) => bytes[i] === value,
          )
        : bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255
    )
      throw new ApiError("ملف الصورة غير صالح");
    try {
      const checked = await decodeRasterPreview(bytes, user.id, {
        maxPixels: 24e6,
      });
      if (checked.mime !== file.type) throw Error("IMAGE_MIME_MISMATCH");
    } catch (error) {
      throw new ApiError(
        "تعذر قبول الصورة؛ ملف غير صالح أو ضغط مرتفع. حاولي لاحقًا.",
        (error as Error).message === "RESOURCE_BUSY" ? 429 : 400,
      );
    }
    const admin = adminClient();
    const { error: schemaError } = await admin
      .from("media_archive")
      .select("file_id")
      .limit(0);
    if (schemaError)
      throw new ApiError("طبّقي ترحيل 003 قبل رفع المرفقات إلى تليجرام.", 503);
    if (invoice) {
      const { data: order, error } = await admin
        .from("orders")
        .select("id,customers!inner(deleted_at)")
        .eq("id", orderId)
        .is("deleted_at", null)
        .is("customers.deleted_at", null)
        .maybeSingle();
      if (error) throw databaseError(error.code, error.message);
      if (!order) throw new ApiError("الطلب غير موجود");
    }
    const { connection } = await readTelegramSettings();
    if (!connection)
      throw new ApiError(
        "اربطي بوت تليجرام من الإعدادات أولاً. لم تُرفع الصورة إلى Supabase.",
        503,
      );
    const path = `${user.id}/${randomUUID()}.${invoice ? "png" : "jpg"}`;
    const telegramForm = new FormData();
    telegramForm.append("chat_id", connection.chatId);
    telegramForm.append(
      "document",
      file,
      invoice ? `invoice-${orderId}.png` : "asoom-image.jpg",
    );
    telegramForm.append(
      "caption",
      `${caption}\nبواسطة: ${profile.name}\nمرجع: ${path}`.slice(0, 1000),
    );
    telegramForm.append("disable_notification", "true");
    let result;
    try {
      result = confirmedDocument(
        await telegramRequest(connection, "sendDocument", telegramForm),
      );
      if (
        result.document.file_size !== undefined &&
        result.document.file_size !== bytes.byteLength
      )
        throw Error("TELEGRAM_FILE_SIZE_MISMATCH");
    } catch {
      throw new ApiError(
        "تعذر تأكيد حفظ المرفق في تليجرام. لم يُحفظ في Supabase؛ أبقي الصورة وحاولي مجدداً.",
        502,
      );
    }
    const { error } = await admin.from("media_archive").insert({
      path,
      caption,
      status: "sent",
      attempts: 1,
      file_id: result.document.file_id,
      file_unique_id: result.document.file_unique_id,
      message_id: result.message_id,
      chat_id: connection.chatId,
      bot_id: connection.token.split(":")[0],
      storage_purged: true,
      mime_type: file.type,
      purpose: invoice ? "invoice" : "attachment",
      order_id: invoice ? orderId : null,
    });
    if (error)
      throw new ApiError(
        "وصل الملف إلى تليجرام لكن تعذر تسجيل مرجعه. تأكدي من تطبيق ترحيل 003؛ لم نحفظ أي ملف في Supabase.",
        503,
      );
    try {
      // Commit archive metadata first; never delete the Telegram file or its recovery reference.
      await verifyTelegramDocument(connection, result.document.file_id, bytes);
    } catch {
      throw new ApiError(
        "حُفظ مرجع المرفق، لكن لم نتأكد من استرجاع محتواه من تليجرام. أبقي الصورة وأعيدي المحاولة؛ لم نحذف الأرشيف.",
        502,
      );
    }
    return NextResponse.json(
      { path, archived: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
