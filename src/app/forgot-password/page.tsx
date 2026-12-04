"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, KeyRound, LoaderCircle, Mail, ShieldCheck } from "lucide-react";
import AuthShell from "@/components/auth-shell";
import PasswordInput from "@/components/password-input";
import { supabase, supabaseConfig } from "@/lib/supabase";
import {
  requestRecoveryCode,
  verifyRecoveryCode,
  saveRecoveredPassword,
} from "@/lib/recovery-code";

type Step = "email" | "code" | "password" | "done";
export default function ForgotPassword() {
  const [step, setStep] = useState<Step>("email"),
    [email, setEmail] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [wait, setWait] = useState(0);
  const verifiedUser = useRef<string | null>(null);
  const lock = useRef(false);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(
      () => setWait((value) => Math.max(0, value - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [wait]);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "تعذر إكمال الطلب؛ تحققي من الاتصال.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const titles = {
    email: "نسيتِ كلمة المرور؟",
    code: "أدخلي كود التحقق",
    password: "كلمة مرور جديدة",
    done: "تم تغيير كلمة المرور",
  };
  const icons = {
    email: Mail,
    code: ShieldCheck,
    password: KeyRound,
    done: Check,
  };
  const Icon = icons[step];
  return (
    <AuthShell>
      <div className="auth-intro">
        <span className="auth-step-icon">
          <Icon size={22} aria-hidden="true" />
        </span>
        <span className="auth-kicker">استعادة حسابك خطوة بخطوة</span>
        <h1>{titles[step]}</h1>
        <p>
          {step === "email"
            ? "اكتبي بريد حسابك المسجّل لطلب كود الاسترداد."
            : step === "code"
              ? "إذا كان البريد مسجلاً والإرسال مفعّلاً، ستصلك رسالة بالكود. راجعي الوارد والرسائل غير المرغوب فيها."
              : step === "password"
                ? "تم التحقق من الكود. اختاري كلمة مرور قوية لا تستخدمينها في مكان آخر."
                : "استخدمي كلمة المرور الجديدة للدخول. بيانات عملك لم تتغير."}
        </p>
      </div>
      <ol className="recovery-steps" aria-label="خطوات الاستعادة">
        {["البريد", "الكود", "كلمة المرور"].map((title, index) => (
          <li
            key={title}
            aria-current={
              index === ["email", "code", "password", "done"].indexOf(step)
                ? "step"
                : undefined
            }
            className={
              index <= ["email", "code", "password", "done"].indexOf(step)
                ? "active"
                : ""
            }
          >
            <span>{index + 1}</span>
            {title}
          </li>
        ))}
      </ol>
      {supabaseConfig.error ? (
        <p role="alert" className="auth-feedback">
          {supabaseConfig.error}
        </p>
      ) : (
        <>
          {step === "email" && (
            <form
              className="auth-form"
              aria-busy={busy}
              onSubmit={(e) => {
                e.preventDefault();
                const value = String(
                  new FormData(e.currentTarget).get("recoveryEmail") || "",
                );
                void run(async () => {
                  if (!supabase) throw new Error("اتصال الخدمة غير مُعدّ");
                  const address = await requestRecoveryCode(
                    supabase.auth,
                    value,
                    location.origin,
                  );
                  setEmail(address);
                  setWait(60);
                  setStep("code");
                });
              }}
            >
              <label>
                بريد الحساب للاسترداد
                <input
                  name="recoveryEmail"
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  required
                  disabled={busy}
                  placeholder="name@example.com"
                  defaultValue={email}
                />
              </label>
              <button className="btn primary full auth-submit" disabled={busy}>
                {busy && (
                  <LoaderCircle
                    size={18}
                    className="auth-spinner"
                    aria-hidden="true"
                  />
                )}
                {busy ? "جارٍ طلب الكود…" : "إرسال كود الاسترداد"}
              </button>
            </form>
          )}
          {step === "code" && (
            <>
              <p className="recovery-recipient">
                بريد الاسترداد: <bdi>{email}</bdi>
              </p>
              <form
                className="auth-form"
                aria-busy={busy}
                onSubmit={(e) => {
                  e.preventDefault();
                  const code = String(
                    new FormData(e.currentTarget).get("recoveryCode") || "",
                  );
                  const form = e.currentTarget;
                  void run(async () => {
                    if (!supabase) throw new Error("اتصال الخدمة غير مُعدّ");
                    verifiedUser.current = await verifyRecoveryCode(
                      supabase.auth,
                      email,
                      code,
                    );
                    form.reset();
                    setStep("password");
                  });
                }}
              >
                <label>
                  كود التحقق
                  <input
                    name="recoveryCode"
                    className="recovery-code-input"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    autoComplete="one-time-code"
                    minLength={6}
                    maxLength={10}
                    required
                    disabled={busy}
                    placeholder="······"
                  />
                </label>
                <button
                  className="btn primary full auth-submit"
                  disabled={busy}
                >
                  {busy && (
                    <LoaderCircle
                      size={18}
                      className="auth-spinner"
                      aria-hidden="true"
                    />
                  )}
                  {busy ? "جارٍ التحقق…" : "تأكيد الكود"}
                </button>
              </form>
              <div className="recovery-options">
                <button
                  type="button"
                  className="text-btn"
                  disabled={busy || wait > 0}
                  onClick={() =>
                    void run(async () => {
                      if (!supabase) return;
                      await requestRecoveryCode(
                        supabase.auth,
                        email,
                        location.origin,
                      );
                      setWait(60);
                      setMessage(
                        "قُبل طلب كود جديد. استخدمي آخر رسالة؛ قبول الطلب لا يضمن وصولها.",
                      );
                    })
                  }
                >
                  {wait > 0
                    ? `إعادة الإرسال بعد ${wait} ثانية`
                    : "إعادة إرسال الكود"}
                </button>
                <button
                  type="button"
                  className="text-btn"
                  disabled={busy}
                  onClick={() => {
                    verifiedUser.current = null;
                    setStep("email");
                    setMessage("");
                  }}
                >
                  تغيير البريد
                </button>
              </div>
              <details className="auth-setup-help">
                <summary>وصل رابط بدلاً من كود، أو لم تصل الرسالة؟</summary>
                <p>
                  يمكن فتح رابط الاستعادة الموجود في الرسالة. ليظهر كود هنا،
                  يحتاج مسؤول المشروع إضافة الكود إلى قالب Reset Password في
                  Supabase وضبط خدمة البريد. لا يعني قبول الطلب أن رسالة وصلت
                  بالفعل.
                </p>
              </details>
            </>
          )}
          {step === "password" && (
            <form
              className="auth-form"
              aria-busy={busy}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const fields = new FormData(form);
                const password = String(fields.get("password") || "");
                const confirm = String(fields.get("confirm") || "");
                void run(async () => {
                  if (password !== confirm)
                    throw new Error("كلمتا المرور غير متطابقتين");
                  if (!supabase || !verifiedUser.current)
                    throw new Error("ابدئي التحقق من البريد والكود أولاً.");
                  const { data, error } = await supabase.auth.getUser();
                  if (error || data.user?.id !== verifiedUser.current) {
                    verifiedUser.current = null;
                    setStep("email");
                    throw new Error(
                      "انتهت جلسة التحقق أو تغير الحساب. اطلبي كوداً جديداً.",
                    );
                  }
                  const result = await saveRecoveredPassword(
                    supabase.auth,
                    password,
                  );
                  form.reset();
                  verifiedUser.current = null;
                  setStep("done");
                  if (!result.signedOut)
                    setMessage(
                      "تم حفظ الكلمة، لكن لم يتأكد إنهاء الجلسة على هذا الجهاز.",
                    );
                });
              }}
            >
              <label>
                كلمة المرور الجديدة
                <PasswordInput
                  name="password"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                  disabled={busy}
                />
              </label>
              <label>
                تأكيد كلمة المرور
                <PasswordInput
                  name="confirm"
                  autoComplete="new-password"
                  minLength={10}
                  maxLength={128}
                  required
                  disabled={busy}
                />
              </label>
              <button className="btn primary full auth-submit" disabled={busy}>
                {busy && (
                  <LoaderCircle
                    size={18}
                    className="auth-spinner"
                    aria-hidden="true"
                  />
                )}
                {busy ? "جارٍ الحفظ…" : "حفظ كلمة المرور الجديدة"}
              </button>
            </form>
          )}
        </>
      )}
      {message && (
        <p role="status" className="auth-feedback recovery-feedback">
          {message}
        </p>
      )}
      <Link
        href="/"
        className={
          step === "done"
            ? "btn primary full auth-submit"
            : "text-btn auth-back-link"
        }
      >
        العودة إلى تسجيل الدخول
      </Link>
    </AuthShell>
  );
}
