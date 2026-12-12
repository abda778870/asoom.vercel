import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  authenticate,
  errorResponse,
  rateLimit,
} from "@/lib/server";
import { archiveMedia } from "@/lib/archive";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const { profile } = await authenticate(request);
    if (profile.role !== "admin") throw new ApiError("للأدمن فقط", 403);
    await rateLimit(request, "migrate-media", 10, 300);
    const admin = adminClient();
    const { data, error } = await admin
      .from("media_archive")
      .select("path,caption")
      .or("file_id.is.null,storage_purged.eq.false")
      .order("created_at")
      .limit(2);
    if (error) throw new ApiError("طبّقي ترحيل 003 أولاً", 503);
    let migrated = 0;
    for (const row of data || [])
      if (await archiveMedia(row.path, row.caption)) migrated++;
    const { count, error: countError } = await admin
      .from("media_archive")
      .select("id", { count: "exact", head: true })
      .or("file_id.is.null,storage_purged.eq.false");
    if (countError) throw new ApiError("تعذر قراءة المرفقات المتبقية", 503);
    return NextResponse.json(
      {
        migrated,
        remaining: count || 0,
        failed: (data?.length || 0) - migrated,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
