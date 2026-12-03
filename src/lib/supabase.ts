import { createClient } from "@supabase/supabase-js";
import { resolveSupabaseConfig } from "./supabase-config";
export const supabaseConfig = resolveSupabaseConfig(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
);
export const isConfigured = supabaseConfig.mode === "cloud";
export const isLocalMode = supabaseConfig.mode === "local";
export const supabase =
  supabaseConfig.mode === "cloud"
    ? createClient(supabaseConfig.url, supabaseConfig.key)
    : null;
export async function api<T>(action: string, payload?: unknown): Promise<T> {
  if (supabaseConfig.error) throw new Error(supabaseConfig.error);
  const session = (await supabase?.auth.getSession())?.data.session;
  if (!session) throw new Error("يرجى تسجيل الدخول أولاً");
  const response = await fetch("/api/data", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({ action, payload }),
  });
  const result = await response.json().catch(() => {
    throw new Error(
      "تعذر قراءة استجابة الخادم. تحققي من الاتصال وإعدادات النشر.",
    );
  });
  if (!response.ok) throw new Error(result.error || "تعذر تنفيذ العملية");
  return result;
}
