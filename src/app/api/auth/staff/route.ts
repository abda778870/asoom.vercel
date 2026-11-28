import { createClient } from "@supabase/supabase-js";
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
      password.length < 8 ||
      password.length > 128
    )
      throw new ApiError("بيانات الدخول غير صحيحة", 401);
    const normalized = username.toLowerCase();
    const admin = adminClient();
    const { data: profile, error: lookupError } = await admin
      .from("profiles")
      .select("id,active")
      .eq("username", normalized)
      .maybeSingle();
    if (lookupError) throw new ApiError("تعذر الاتصال بخدمة الدخول", 503);
    // Always authenticate, including unknown users; never reveal whether a username exists.
    const auth = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data, error } = await auth.auth.signInWithPassword({
      email: `${normalized}@staff.asoom.internal`,
      password,
    });
    if (
      error ||
      !profile?.active ||
      !data.session ||
      data.user?.id !== profile.id
    )
      throw new ApiError("بيانات الدخول غير صحيحة أو الحساب غير مفعّل", 401);
    return NextResponse.json(
      {
        session: {
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
