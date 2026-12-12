import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { ApiError, errorResponse, readJson } from "@/lib/server";
import {
  createRecoveryBackup,
  sendRecoveryBackup,
} from "@/lib/recovery-server";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const secret = process.env.CRON_SECRET,
      actual = Buffer.from(request.headers.get("Authorization") || ""),
      expected = Buffer.from(`Bearer ${secret}`);
    if (
      !secret ||
      secret.length < 32 ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new ApiError("غير مصرح", 401);
    const body = await readJson(request, 1000);
    if (typeof body?.password !== "string")
      throw new ApiError("كلمة التشفير مطلوبة");
    const { bytes } = await createRecoveryBackup(body.password);
    await sendRecoveryBackup(
      bytes,
      `asoom-recovery-${new Date().toISOString().slice(0, 10)}.asoom`,
    );
    return NextResponse.json(
      { ok: true, delivered: true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(
      e instanceof ApiError
        ? e
        : new ApiError("تعذر تأكيد إرسال نسخة الاسترجاع", 502),
    );
  }
}
