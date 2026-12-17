import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  errorResponse,
  databaseError,
} from "@/lib/server";
import { verifyMediaTicket } from "@/lib/media-tickets";
import { readTelegramSettings } from "@/lib/telegram-settings";
import { telegramRequest } from "@/lib/telegram-client";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    let ticket;
    try {
      ticket = verifyMediaTicket(
        new URL(request.url).searchParams.get("ticket") || "",
        process.env.SUPABASE_SERVICE_ROLE_KEY || "",
      );
    } catch {
      throw new ApiError("رابط المرفق غير صالح أو منتهي؛ حدّثي الصفحة.", 401);
    }
    const admin = adminClient();
    const { data: profile, error: profileError } = await admin
      .from("profiles")
      .select("active")
      .eq("id", ticket.userId)
      .maybeSingle();
    if (profileError || !profile?.active) throw new ApiError("غير مصرح", 403);
    const scope = await admin
      .from("desk_access")
      .select("actor")
      .eq("actor", ticket.userId)
      .maybeSingle();
    if (scope.error || scope.data) throw new ApiError("المرفق غير متاح", 403);
    const available = await admin.rpc("media_record_available", {
      media_path: ticket.path,
      viewer: ticket.userId,
    });
    if (available.error)
      throw databaseError(available.error.code, available.error.message);
    if (!available.data) throw new ApiError("المرفق غير مرتبط بسجل متاح", 404);
    const { data: media, error } = await admin
      .from("media_archive")
      .select("file_id,bot_id,mime_type")
      .eq("path", ticket.path)
      .maybeSingle();
    if (error || !media?.file_id)
      throw new ApiError(
        "المرفق القديم يحتاج نقلاً إلى تليجرام من الإعدادات أولاً.",
        409,
      );
    const { connection } = await readTelegramSettings();
    if (!connection || connection.token.split(":")[0] !== media.bot_id)
      throw new ApiError(
        "اربطي البوت الأصلي نفسه لعرض المرفقات المستعادة.",
        409,
      );
    const form = new FormData();
    form.append("file_id", media.file_id);
    const file = (await telegramRequest(connection, "getFile", form)) as {
      file_path?: string;
      file_size?: number;
    };
    if (
      !file?.file_path ||
      (file.file_size && file.file_size > 2097152) ||
      !/^[a-zA-Z0-9_/. -]+$/.test(file.file_path) ||
      file.file_path.includes("..")
    )
      throw new ApiError("مرجع الملف غير صالح");
    const response = await fetch(
      `https://api.telegram.org/file/bot${connection.token}/${file.file_path.split("/").map(encodeURIComponent).join("/")}`,
      {
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        cache: "no-store",
      },
    );
    if (
      !response.ok ||
      Number(response.headers.get("content-length")) > 2097152
    )
      throw new ApiError("تعذر تحميل المرفق من تليجرام", 502);
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 2097152)
      throw new ApiError("المرفق أكبر من المسموح", 413);
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": media.mime_type || "image/jpeg",
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return errorResponse(
      e instanceof ApiError
        ? e
        : new ApiError(
            "تعذر تحميل الصورة من تليجرام. تحققي من البوت والاتصال.",
            502,
          ),
    );
  }
}
