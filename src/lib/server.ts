import { readBoundedResponse } from "./server/bounded-response";
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import type { Profile } from "./domain";
import { resolveSupabaseConfig } from "./supabase-config";
export class ApiError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new ApiError("لم يتم إعداد اتصال الخادم بـ Supabase بعد", 503);
  const config = resolveSupabaseConfig(url, "server-url-validation");
  if (config.mode !== "cloud")
    throw new ApiError(config.error || "اتصال الخادم غير معدّ", 503);
  return createClient(config.url, key.trim(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
export async function authenticate(request: Request, allowDesk = false) {
  const token = request.headers
    .get("Authorization")
    ?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new ApiError("يجب تسجيل الدخول", 401);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
    key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new ApiError("اتصال قاعدة البيانات غير معدّ", 503);
  const config = resolveSupabaseConfig(url, key);
  if (config.mode !== "cloud")
    throw new ApiError(config.error || "اتصال قاعدة البيانات غير معدّ", 503);
  const client = createClient(config.url, config.key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user)
    throw new ApiError("انتهت الجلسة، سجّلي الدخول مجدداً", 401);
  const { data: profile, error: profileError } = await client.rpc("my_profile");
  if (profileError?.code === "P0080") {
    if (!allowDesk) throw new ApiError("هذه العملية خارج مساحة المهام", 403);
    const desk = await client.rpc("desk_session");
    if (
      desk.error ||
      !desk.data?.taskOnly ||
      desk.data.id !== data.user.id ||
      !desk.data.active
    )
      throw new ApiError("الحساب غير متاح", 403);
    return { client, user: data.user, profile: desk.data as Profile };
  }
  if (profileError)
    throw databaseError(profileError.code, profileError.message);
  if (!profile?.active)
    throw new ApiError("الحساب غير مفعّل أو ليس له ملف صلاحيات", 403);
  return { client, user: data.user, profile: profile as Profile };
}
export function errorResponse(error: unknown) {
  if (error instanceof ApiError)
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  console.error(
    "As oom server error:",
    error instanceof Error ? error.message : "unknown",
  );
  return NextResponse.json(
    { error: "تعذر تنفيذ العملية. تحققي من الاتصال وإعدادات الخدمة." },
    { status: 500 },
  );
}
export function requirePermission(
  profile: Profile,
  key: keyof Profile["permissions"],
) {
  if (
    profile.role !== "admin" &&
    !profile.permissions.workAdmin &&
    !profile.permissions[key]
  )
    throw new ApiError("ليس لديك صلاحية لهذه العملية", 403);
}
export async function rateLimit(
  request: Request,
  scope: string,
  limit = 10,
  seconds = 900,
  identity?: string,
) {
  const ip =
    request.headers.get("x-real-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  // An explicit subject enforces a cross-network account/order limit in addition to IP limits.
  const key = createHash("sha256")
    .update(`${scope}:${identity ?? ip}`)
    .digest("hex");
  const { data, error } = await adminClient().rpc("check_rate_limit", {
    rate_key: key,
    max_hits: limit,
    window_seconds: seconds,
  });
  if (error)
    throw new ApiError(
      "تعذر التحقق من حدود الاستخدام. تأكدي من تطبيق ترحيل قاعدة البيانات.",
      503,
    );
  if (!data)
    throw new ApiError(
      "محاولات كثيرة. يرجى الانتظار قليلاً ثم المحاولة مجدداً.",
      429,
    );
}
export async function readJson(request: Request, max = 30000) {
  if (!request.body) throw new ApiError("بيانات الطلب غير صالحة");
  let bytes: Buffer;
  try {
    bytes = await readBoundedResponse(
      new Response(request.body, { headers: request.headers }),
      max,
      10000,
    );
  } catch (error) {
    throw new ApiError(
      (error as Error).message === "RESPONSE_BODY_LIMIT"
        ? "حجم الطلب أكبر من المسموح"
        : "تعذر قراءة بيانات الطلب",
      (error as Error).message === "RESPONSE_BODY_LIMIT" ? 413 : 400,
    );
  }
  const raw = bytes.toString("utf8");
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError("بيانات الطلب غير صالحة");
  }
}
export function databaseError(code: string | undefined, message: string) {
  if (
    code &&
    ["42P01", "42883", "42703", "PGRST202", "PGRST204", "PGRST205"].includes(
      code,
    )
  )
    return new ApiError(
      "تهيئة قاعدة البيانات غير مكتملة. راجعي نجاح ترحيلات الجداول على نفس مشروع Supabase؛ لم نفتح تخزيناً محلياً بديلاً.",
      503,
    );
  if (code === "23503")
    return new ApiError(
      "لا يمكن تنفيذ العملية لوجود بيانات مرتبطة. راجعي العميل أو القسم.",
    );
  if (code === "23505")
    return new ApiError("اسم المستخدم أو السجل موجود بالفعل");
  if (code === "23514" || code === "22P02" || code === "22003")
    return new ApiError("بيانات غير صالحة. راجعي المبالغ والحقول المطلوبة.");
  if (code === "P0001") return new ApiError(message);
  return new ApiError(
    "تعذر حفظ البيانات. راجعي تهيئة قاعدة البيانات والصلاحيات.",
    400,
  );
}
