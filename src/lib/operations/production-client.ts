"use client";
import type { OperationsPort, OperationPanel } from "../operations-ui";

/**
 * Companion to the ORIGINAL SalesApp, not a replacement WorkspaceConnection.
 * Original login, /api/data, invoice rendering and Telegram upload/media remain untouched.
 * No preview credentials, local cookies, optimistic result, or local persistence fallback.
 * Intentionally not mounted until the server/legacy-data bridge is verified and activated.
 */
export function createProductionOperationsPort(
  getAccessToken: () => Promise<string | undefined> = async () => {
    const { supabase } = await import("../supabase");
    return (await supabase?.auth.getSession())?.data.session?.access_token;
  },
  transport: typeof fetch = fetch,
): OperationsPort {
  async function call<T>(
    path: string,
    input?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const token = await getAccessToken();
    if (!token) throw new Error("يرجى تسجيل الدخول أولاً");
    const response = await transport("/api/operations/" + path, {
      method: input === undefined ? "GET" : "POST",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    });
    const result = await response.json();
    if (!response.ok)
      throw new Error(result.error || "لم يؤكد الخادم العملية.");
    return result as T;
  }
  return {
    async readEvidence(orderId, imageId, signal) {
      const token = await getAccessToken();
      if (!token) throw Error("يرجى تسجيل الدخول أولاً");
      const response = await transport(
        `/api/operations/proof-media/${encodeURIComponent(orderId)}/${encodeURIComponent(imageId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
          signal,
        },
      );
      if (!response.ok || response.headers.get("content-type") !== "image/jpeg")
        throw Error("تعذر تحميل الإثبات الخاص.");
      return response.blob();
    },
    load(orderId, section, signal, query) {
      const params = new URLSearchParams({
        orderId,
        section,
        ...(query?.question ? { question: query.question } : {}),
      });
      return call<OperationPanel>("panel?" + params, undefined, signal);
    },
    async execute(input) {
      const result = await call<{ confirmed: boolean; message: string }>(
        "execute",
        input,
      );
      if (result.confirmed !== true || typeof result.message !== "string")
        throw new Error("لم يؤكد الخادم الحفظ الدائم للعملية.");
      return { confirmed: true, message: result.message };
    },
  };
}
