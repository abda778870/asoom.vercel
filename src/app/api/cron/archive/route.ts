import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { archiveMedia, flushGarbage } from "@/lib/archive";
import { adminClient, ApiError, errorResponse } from "@/lib/server";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    const auth = request.headers.get("Authorization") || "";
    const expected = `Bearer ${secret}`;
    if (
      !secret ||
      auth.length !== expected.length ||
      !timingSafeEqual(Buffer.from(auth), Buffer.from(expected))
    )
      throw new ApiError("غير مصرح", 401);
    const admin = adminClient();
    const { data, error } = await admin
      .from("media_archive")
      .select("path,caption")
      .or("file_id.is.null,storage_purged.eq.false")
      .order("created_at")
      .limit(2);
    if (error) throw new ApiError("تعذر قراءة قائمة الأرشفة", 500);
    let sent = 0;
    for (const job of data || [])
      if (await archiveMedia(job.path, job.caption)) sent++;
    const removed = await flushGarbage();
    return NextResponse.json({ queued: data?.length || 0, sent, removed });
  } catch (error) {
    return errorResponse(error);
  }
}
