"use client";
import PasswordInput from "@/components/password-input";
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase, supabaseConfig } from "@/lib/supabase";
import { Brand } from "@/components/ui";
export default function ResetPassword() {
  const [message, setMessage] = useState(""),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase?.auth
      .getSession()
      .then(({ data }) => setReady(Boolean(data.session)));
    const listener = supabase?.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY" || session) setReady(true);
    });
    return () => listener?.data.subscription.unsubscribe();
  }, []);
  return (
    <div
      className="auth-screen"
      style={{ display: "grid", gridTemplateColumns: "1fr" }}
    >
      <div className="auth-card">
        <Brand />
        <h1>بداية آمنة جديدة.</h1>
        <p>أدخلي كلمة مرور جديدة لحسابك.</p>
        {ready ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const f = new FormData(e.currentTarget);
              if (f.get("password") !== f.get("confirm")) {
                setMessage("كلمتا المرور غير متطابقتين");
                setBusy(false);
                return;
              }
              const { error } = await supabase!.auth.updateUser({
                password: String(f.get("password")),
              });
              if (error)
                setMessage("تعذر تحديث كلمة المرور. اطلبي رابطاً جديداً.");
              else {
                setMessage("تم تحديث كلمة المرور بنجاح.");
                await supabase!.auth.signOut();
                setReady(false);
              }
              setBusy(false);
            }}
          >
            <label>
              كلمة المرور الجديدة
              <PasswordInput
                name="password"
                required
                minLength={10}
                autoComplete="new-password"
              />
            </label>
            <label>
              تأكيد كلمة المرور
              <PasswordInput
                name="confirm"
                required
                minLength={10}
                autoComplete="new-password"
              />
            </label>
            <button className="btn primary full" disabled={busy}>
              {busy ? "جارٍ التحديث…" : "حفظ كلمة المرور"}
            </button>
          </form>
        ) : (
          <p className="form-note">
            {supabaseConfig.error ||
              "افتحي هذه الصفحة من رابط استعادة كلمة المرور المُرسل إلى بريدك."}
          </p>
        )}
        {message && (
          <p role="status" className="form-note">
            {message}
          </p>
        )}
        <Link href="/" className="text-btn" style={{ marginTop: 25 }}>
          العودة إلى تسجيل الدخول ←
        </Link>
      </div>
    </div>
  );
}
