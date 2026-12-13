"use client";
import { useState, useEffect } from "react";
async function originalAuthorization(): Promise<Record<string, string>> {
  const { supabase } = await import("@/lib/supabase");
  const token = (await supabase?.auth.getSession())?.data.session?.access_token;
  if (!token) throw Error("يرجى تسجيل الدخول أولاً");
  return { Authorization: `Bearer ${token}` };
}

export default function PrivateIntakeImage({
  url,
  production,
}: {
  url: string;
  production: boolean;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    (async () => {
      const headers = production ? await originalAuthorization() : {};
      const response = await fetch(url, {
        headers,
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) return;
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    })().catch(() => {});
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, production]);
  async function download() {
    const headers = production ? await originalAuthorization() : {};
    const response = await fetch(url + "/original", {
      headers,
      cache: "no-store",
    });
    if (!response.ok) return;
    const object = URL.createObjectURL(await response.blob());
    const a = document.createElement("a");
    a.href = object;
    a.download = "asoom-original";
    a.click();
    setTimeout(() => URL.revokeObjectURL(object), 60000);
  }
  return (
    <>
      {src && (
        <img
          src={src}
          alt="صورة أصلها محفوظ من طلب العميلة"
          style={{ width: 150, maxWidth: "100%" }}
        />
      )}
      <button type="button" onClick={() => download().catch(() => {})}>
        تنزيل الأصل الخاص
      </button>
    </>
  );
}
