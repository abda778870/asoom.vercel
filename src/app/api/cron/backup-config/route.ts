import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/server";
import { readTelegramSettings } from "@/lib/telegram-settings";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Private machine-to-machine handoff for the encrypted pg_dump job, never called by the browser. */
export async function POST(request: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    const actual = Buffer.from(request.headers.get("Authorization") || "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (
      !secret ||
      secret.length < 32 ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new ApiError("غير مصرح", 401);
    const { connection } = await readTelegramSettings();
    if (!connection) throw new ApiError("لم يُحفظ ربط تليجرام بعد", 503);
    return NextResponse.json(connection, {
      headers: {
        "Cache-Control": "no-store, private, max-age=0",
        Pragma: "no-cache",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
