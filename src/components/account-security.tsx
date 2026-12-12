"use client";
import { useEffect, useRef, useState } from "react";
import { MailCheck, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { realEmail, authFeedback } from "@/lib/auth-feedback";
import type { Profile } from "@/lib/domain";

export default function AccountSecurity({
  profile,
  onlyTechnical = false,
}: {
  profile: Profile;
  onlyTechnical?: boolean;
}) {
  const lock = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [identityRevision, setIdentityRevision] = useState(0);
  const [deferred, setDeferred] = useState(false);
  const [challenge, setChallenge] = useState("");
  const [destination, setDestination] = useState("");
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  const [current, setCurrent] = useState(""),
    [pending, setPending] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    const changed = () => setIdentityRevision((value) => value + 1);
    window.addEventListener("asoom-account-email-updated", changed);
    supabase?.auth
      .getUser()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error || data.user?.id !== profile.id) {
          setMessage(
            "تعذر التحقق من حسابك. أعيدي تسجيل الدخول قبل تغيير البريد.",
          );
          return;
        }
        setCurrent(data.user.email || "");
        setPending(data.user.new_email || "");
        setLoaded(true);
      })
      .catch(() => {
        if (alive)
          setMessage("تعذر تحميل بيانات أمان الحساب؛ تحققي من الاتصال.");
      });
    return () => {
      alive = false;
      window.removeEventListener("asoom-account-email-updated", changed);
    };
  }, [profile.id, identityRevision]);
  const technical = loaded && !realEmail(current);
  useEffect(() => {
    if (!onlyTechnical || !technical || deferred) return;
    if (!dialogRef.current?.open) dialogRef.current?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [onlyTechnical, technical, deferred]);
  async function onboarding(action: "send" | "verify", code?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const session = (await supabase?.auth.getSession())?.data.session;
      if (!session) throw new Error("انتهت الجلسة؛ أعيدي تسجيل الدخول.");
      const response = await fetch("/api/account/email", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action, email: destination, challenge, code }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "تعذر تأكيد البريد");
      if (action === "send") {
        setChallenge(result.challenge);
        setCooldown(60);
      } else {
        setCurrent(result.email);
        setPending("");
        setChallenge("");
        await supabase?.auth.refreshSession();
        window.dispatchEvent(new Event("asoom-account-email-updated"));
      }
      setMessage(result.message);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "تعذر الاتصال بخدمة البريد",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (onlyTechnical && (!technical || deferred)) return null;
  const setup = onlyTechnical && technical;
  const content = (
    <section
      className={
        setup ? "account-security recovery-onboarding" : "account-security"
      }
    >
      {setup ? (
        <>
          <div className="onboarding-heading">
            <span className="onboarding-icon" aria-hidden="true">
              <MailCheck size={24} />
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label="إغلاق نافذة إعداد البريد"
              disabled={busy}
              onClick={() => setDeferred(true)}
            >
              <X size={20} />
            </button>
          </div>
          <h3 id="onboarding-title">احفظي بريد الاسترداد</h3>
          <p className="onboarding-intro">
            خطوة بسيطة لحماية حسابك والعودة إليه بسهولة.
          </p>
          <ol className="onboarding-steps" aria-label="خطوات إعداد البريد">
            <li
              aria-current={!challenge ? "step" : undefined}
              className={!challenge ? "active" : "complete"}
            >
              <span>1</span>إضافة البريد
            </li>
            <li
              aria-current={challenge ? "step" : undefined}
              className={challenge ? "active" : ""}
            >
              <span>2</span>تأكيد الرمز
            </li>
          </ol>
        </>
      ) : (
        <h3>أمان الحساب وبريد الاسترداد</h3>
      )}
      {!technical && (
        <>
          <p>
            بريدك المؤكّد للاسترداد: <bdi>{current}</bdi>. تغيير البريد يحتاج
            تأكيد الملكية ولا يغيّر سجلات عملك.
          </p>
          {pending && (
            <p>
              تغيير ينتظر التأكيد: <bdi>{pending}</bdi>
            </p>
          )}
        </>
      )}
      {technical ? (
        <div>
          <p
            className="form-note"
            id={setup ? "onboarding-description" : undefined}
          >
            أدخلي بريدك ثم أكّدي الكود الذي يصلك. نحفظه لحسابك وتختفي هذه الخطوة
            تلقائياً؛ لا تحتاجين تعديل أي شيء في قاعدة البيانات.
          </p>
          {!challenge ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onboarding("send");
              }}
            >
              <label>
                بريدك للاسترداد
                <input
                  type="email"
                  placeholder="name@example.com"
                  autoComplete="email"
                  dir="ltr"
                  maxLength={254}
                  required
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                />
              </label>
              <button className="btn primary" disabled={busy || cooldown > 0}>
                {busy
                  ? "جارٍ الطلب…"
                  : cooldown > 0
                    ? `انتظري ${cooldown} ثانية`
                    : "حفظ وإرسال رمز التأكيد"}
              </button>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void onboarding(
                  "verify",
                  String(new FormData(e.currentTarget).get("code") || ""),
                );
              }}
            >
              <p>
                أُرسل طلب التأكيد إلى <bdi>{destination}</bdi>. الرمز صالح لعشر
                دقائق وخمس محاولات.
              </p>
              <label>
                رمز تأكيد البريد
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  dir="ltr"
                  minLength={8}
                  maxLength={8}
                  required
                />
              </label>
              <button className="btn primary" disabled={busy}>
                {busy ? "جارٍ التحقق…" : "تأكيد البريد"}
              </button>
              <button
                className="btn secondary"
                type="button"
                disabled={busy || cooldown > 0}
                onClick={() => void onboarding("send")}
              >
                {cooldown > 0
                  ? `إعادة الإرسال بعد ${cooldown} ثانية`
                  : "إعادة إرسال الرمز"}
              </button>
              <button
                className="btn secondary"
                type="button"
                disabled={busy}
                onClick={() => {
                  setChallenge("");
                  setMessage("");
                }}
              >
                تعديل البريد
              </button>
            </form>
          )}
        </div>
      ) : (
        loaded && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const email = realEmail(
                String(new FormData(e.currentTarget).get("accountEmail") || ""),
              );
              if (!email || email === current.toLowerCase()) {
                setMessage("اختاري بريداً حقيقياً مختلفاً تملكين الوصول إليه.");
                return;
              }
              setBusy(true);
              setMessage("");
              try {
                if (!supabase) throw new Error();
                const { data: verified, error: identityError } =
                  await supabase.auth.getUser();
                if (identityError || verified.user?.id !== profile.id)
                  throw new Error();
                const { error } = await supabase.auth.updateUser(
                  { email },
                  { emailRedirectTo: location.origin },
                );
                if (error) {
                  setMessage(authFeedback(error, "update"));
                  return;
                }
                setPending(email);
                setMessage(
                  "تم قبول طلب تغيير البريد، وليس تأكيده. افتحي رسائل التأكيد في البريد الحالي والجديد حسب إعدادات Supabase. أبقي بريدك الحالي حتى يكتمل التغيير، ثم أعيدي الدخول بالبريد الجديد.",
                );
              } catch {
                setMessage(authFeedback(null, "update"));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              بريد الدخول والاسترداد الجديد
              <input
                name="accountEmail"
                type="email"
                autoComplete="email"
                dir="ltr"
                maxLength={254}
                required
              />
            </label>
            <button className="btn secondary" disabled={busy}>
              {busy ? "جارٍ الطلب…" : "طلب تغيير البريد مع التأكيد"}
            </button>
          </form>
        )
      )}
      {setup && (
        <button
          type="button"
          className="text-btn"
          disabled={busy}
          onClick={() => setDeferred(true)}
        >
          إعداد البريد لاحقاً
        </button>
      )}
      {message && (
        <p className="account-feedback" role="status">
          {message}
        </p>
      )}
    </section>
  );
  return setup ? (
    <dialog
      className="recovery-first-dialog"
      ref={dialogRef}
      aria-label="تجهيز بريد الاسترداد لأول دخول"
      aria-describedby="onboarding-description"
      onCancel={() => setDeferred(true)}
    >
      {content}
    </dialog>
  ) : (
    content
  );
}
