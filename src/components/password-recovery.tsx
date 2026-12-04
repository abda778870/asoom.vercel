"use client";
import { LoaderCircle, Mail } from "lucide-react";
import { useId, useState } from "react";
import { supabase } from "@/lib/supabase";
import { authFeedback, realEmail } from "@/lib/auth-feedback";
export default function PasswordRecovery() {
  const panelId = useId();
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <div className="account-recovery">
      <button
        type="button"
        className="text-btn"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
      >
        نسيتِ كلمة المرور؟
      </button>
      {open && (
        <form
          id={panelId}
          className="auth-form"
          aria-busy={busy}
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            const email = realEmail(
              String(
                new FormData(event.currentTarget).get("recoveryEmail") || "",
              ),
            );
            if (!email) {
              setMessage(
                "أدخلي بريد الحساب الحقيقي المؤكّد، وليس اسم المستخدم أو عنوان staff.asoom.internal.",
              );
              return;
            }
            setBusy(true);
            setMessage("");
            try {
              if (!supabase) throw new Error();
              const { error } = await supabase.auth.resetPasswordForEmail(
                email,
                { redirectTo: `${location.origin}/reset-password` },
              );
              setMessage(
                error
                  ? authFeedback(error, "recovery")
                  : "إذا كان البريد مسجلاً ومسموحاً بالإرسال إليه فستصلك رسالة استعادة. راجعي الوارد والرسائل غير المرغوب فيها. قبول الطلب لا يضمن وصول البريد.",
              );
            } catch {
              setMessage(authFeedback(null, "recovery"));
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="recovery-heading">
            <Mail size={18} aria-hidden="true" />
            <h2>نرجعك لمساحتك</h2>
          </div>
          <p className="form-note">
            أدخلي بريد حسابك وسنطلب إرسال رابط لتعيين كلمة مرور جديدة.
          </p>
          <label>
            بريد الحساب للاسترداد
            <input
              name="recoveryEmail"
              type="email"
              autoComplete="email"
              dir="ltr"
              required
              maxLength={254}
              disabled={busy}
              placeholder="name@example.com"
            />
          </label>
          <button className="btn secondary full" disabled={busy}>
            {busy && (
              <LoaderCircle
                size={17}
                className="auth-spinner"
                aria-hidden="true"
              />
            )}
            {busy ? "جارٍ طلب الرابط…" : "إرسال رابط الاستعادة"}
          </button>
          <p className="form-note">
            استعادة البريد متاحة لكل حساب له بريد حقيقي، وليس للأدمن فقط. لا
            ترسلي رابط الاستعادة لأي شخص.
          </p>
          {message && (
            <p role="status" className="auth-feedback">
              {message}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
