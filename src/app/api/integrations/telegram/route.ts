import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  authenticate,
  errorResponse,
  rateLimit,
  readJson,
} from "@/lib/server";
import {
  publicTelegramStatus,
  readTelegramSettings,
  saveTelegramSettings,
} from "@/lib/telegram-settings";
import { validateTelegramConnection } from "@/lib/telegram-crypto";
import { testTelegramConnection } from "@/lib/telegram-client";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function admin(request: Request) {
  const auth = await authenticate(request);
  if (auth.profile.role !== "admin")
    throw new ApiError("إعدادات التكامل للأدمن فقط", 403);
  return auth;
}
export async function GET(request: Request) {
  try {
    await admin(request);
    return NextResponse.json(
      publicTelegramStatus(await readTelegramSettings()),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
export async function POST(request: Request) {
  try {
    const { profile } = await admin(request);
    await rateLimit(request, "telegram-settings", 6, 300);
    const body = await readJson(request, 3000);
    if (!body || !["save", "test"].includes(body.action))
      throw new ApiError("عملية غير صالحة");
    let connection;
    if (body.action === "save") {
      const current = await readTelegramSettings(
        typeof body.token === "string" && Boolean(body.token.trim()),
      );
      if (current.migrationRequired)
        throw new ApiError(
          "شغّلي ترحيل 002_telegram_settings.sql في Supabase أولاً.",
          503,
        );
      if (typeof body.token !== "string" || typeof body.chatId !== "string")
        throw new ApiError("أدخلي بيانات البوت والمحادثة");
      try {
        connection = validateTelegramConnection({
          token: body.token.trim() || current.connection?.token || "",
          chatId: body.chatId,
        });
      } catch (e) {
        throw new ApiError((e as Error).message);
      }
    } else connection = (await readTelegramSettings()).connection;
    if (!connection) throw new ApiError("احفظي ربط البوت أولاً");
    if (body.action === "save") {
      const { data: otherBot, error } = await adminClient()
        .from("media_archive")
        .select("id")
        .not("file_id", "is", null)
        .neq("bot_id", connection.token.split(":")[0])
        .limit(1);
      if (error) throw new ApiError("طبّقي ترحيل 003 قبل تعديل ربط البوت.", 503);
      if (otherBot?.length)
        throw new ApiError(
          "لديك مرفقات مرتبطة ببوت آخر. استخدمي البوت الأصلي نفسه حتى لا تنقطع مراجع الصور.",
          409,
        );
    }
    try {
      await testTelegramConnection(connection);
    } catch (e) {
      throw new ApiError((e as Error).message, 502);
    }
    if (body.action === "save")
      await saveTelegramSettings(connection, profile.id);
    return NextResponse.json(
      { ok: true, ...publicTelegramStatus(await readTelegramSettings()) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
