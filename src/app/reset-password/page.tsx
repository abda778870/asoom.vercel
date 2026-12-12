"use client";
import PasswordInput from "@/components/password-input";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { supabase, supabaseConfig } from "@/lib/supabase";
import { recoverySession } from "@/lib/recovery-auth";
import { authFeedback } from "@/lib/auth-feedback";
import type { Session } from "@supabase/supabase-js";
import AuthShell from "@/components/auth-shell";
import { KeyRound, LoaderCircle } from "lucide-react";
export default function ResetPassword() {
  const [message, setMessage] = useState(""),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  const initialization = useRef<Promise<Session | null> | null>(null);
  useEffect(() => {
    let alive = true;
    if (!supabase) return;
    initialization.current ||= recoverySession(supabase.auth, location.href);
    initialization.current
      .then((session) => {
        if (!alive) return;
        setReady(Boolean(session));
        // Remove link credentials only after the SDK has processed them.
        if (session) history.replaceState(null, "", location.pathname);
      })
      .catch((error) => {
        if (alive) {
          setReady(false);
          setMessage((error as Error).message);
          history.replaceState(null, "", location.pathname);
        }
      });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <AuthShell>
      <div className="auth-intro">
        <span className="auth-step-icon">
          <KeyRound size={21} aria-hidden="true" />
        </span>
        <span className="auth-kicker">استعادة الوصول إلى حسابك</span>
        <h1>بداية آمنة جديدة.</h1>
        <p>بعد قبول رابط الاستعادة أو دعوة الحساب، اختاري كلمة مرور جديدة.</p>
      </div>
      {ready ? (
        <form
          className="auth-form"
          aria-busy={busy}
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            setBusy(true);
            const f = new FormData(e.currentTarget);
            if (f.get("password") !== f.get("confirm")) {
              setMessage("كلمتا المرور غير متطابقتين");
              setBusy(false);
              return;
            }
            setMessage("");
            let passwordSaved = false;
            try {
              if (!supabase) throw new Error();
              const { error } = await supabase.auth.updateUser({
                password: String(f.get("password")),
              });
              if (error) {
                setMessage(authFeedback(error, "update"));
                return;
              }
              passwordSaved = true;
              setReady(false);
              setMessage(
                "تم حفظ كلمة المرور بنجاح. عودي إلى تسجيل الدخول واستخدميها؛ قد يحتاج الحساب الجديد قبول الدعوة وتفعيل صلاحياته.",
              );
              const { error: logoutError } = await supabase.auth.signOut({
                scope: "local",
              });
              if (logoutError)
                setMessage(
                  "تم حفظ كلمة المرور، لكن لم يتأكد إنهاء الجلسة على هذا الجهاز. عودي إلى الموقع وتحققي من حسابك.",
                );
            } catch {
              setMessage(
                passwordSaved
                  ? "تم حفظ كلمة المرور، لكن تعذر التأكد من إنهاء الجلسة على هذا الجهاز. عودي إلى الموقع وتحققي من حسابك."
                  : authFeedback(null, "update"),
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            كلمة المرور الجديدة
            <PasswordInput
              name="password"
              required
              minLength={10}
              maxLength={128}
              autoComplete="new-password"
              disabled={busy}
            />
          </label>
          <label>
            تأكيد كلمة المرور
            <PasswordInput
              name="confirm"
              required
              minLength={10}
              maxLength={128}
              autoComplete="new-password"
              disabled={busy}
            />
          </label>
          <button className="btn primary full" disabled={busy}>
            {busy && (
              <LoaderCircle
                size={18}
                className="auth-spinner"
                aria-hidden="true"
              />
            )}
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
        <p role="status" className="auth-feedback">
          {message}
        </p>
      )}
      <Link href="/" className="text-btn auth-back-link">
        العودة إلى تسجيل الدخول ←
      </Link>
    </AuthShell>
  );
}
