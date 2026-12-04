import { createClient } from "@supabase/supabase-js";
import { usernameSession } from "@/lib/staff-login";
import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  errorResponse,
  rateLimit,
  readJson,
} from "@/lib/server";
export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    await rateLimit(request, "staff-login", 10, 900);
    const { username, password } = await readJson(request, 2000);
    if (
      typeof username !== "string" ||
      !/^[a-zA-Z0-9_]{3,32}$/.test(username) ||
      typeof password !== "string" ||
      password.length < 6 ||
      password.length > 128
    )
      throw new ApiError("بيانات الدخول غير صحيحة", 401);
    const normalized = username.toLowerCase();
    const admin = adminClient();
    const auth = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    let session;
    try {
      session = await usernameSession(admin, auth, normalized, password);
    } catch {
      throw new ApiError("تعذر الاتصال بخدمة الدخول", 503);
    }
    if (!session)
      throw new ApiError("بيانات الدخول غير صحيحة أو الحساب غير مفعّل", 401);
    return NextResponse.json(
      {
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
