/** Browser transport shared by authenticated progressive intelligence screens. */
export async function smartApi<T>(
  production: boolean,
  path: string,
  method = "GET",
  value?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (production) {
    const { supabase } = await import("../supabase");
    const token = (await supabase?.auth.getSession())?.data.session
      ?.access_token;
    if (!token) throw Error("يرجى تسجيل الدخول");
    headers.Authorization = `Bearer ${token}`;
  } else if (method !== "GET") {
    const r = await fetch("/api/operations/workspace", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const s = await r.json();
    if (!r.ok) throw Error(s.error || "يرجى تسجيل الدخول");
    headers["X-ASOOM-CSRF"] = s.csrf;
  }
  const r = await fetch("/api/operations/" + path, {
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "تعذر تأكيد العملية؛ لم نفترض نجاحها.");
  return data;
}
