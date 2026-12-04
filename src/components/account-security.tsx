"use client";
import { useEffect, useRef, useState } from "react";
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
    };
  }, [profile.id]);
  const technical = loaded && !realEmail(current);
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
  if (onlyTechnical && !technical) return null;
  return (
    <section className="account-security">
      <h3>أمان الحساب وبريد الاسترداد</h3>
      <p>
        نستخدم بريد حسابك المؤكّد للاسترداد. تغييره يغيّر بريد الدخول أيضاً، وليس
        إضافة بريد ثانٍ مستقل. لا يصبح البريد الجديد فعّالاً بمجرد كتابته.
      </p>
      {loaded && (
        <p>
          البريد الحالي:{" "}
          <bdi>
            {technical ? "حساب باسم مستخدم، بلا بريد استرداد حقيقي" : current}
          </bdi>
        </p>
      )}
      {pending && (
        <p>
          يوجد تغيير بريد ينتظر التأكيد: <bdi>{pending}</bdi>. اتبعي رسائل
          التأكيد المطلوبة من Supabase.
        </p>
      )}
      {technical ? (
        <div>
          <p className="form-note">
            أضيفي بريدك لاسترداد كلمة المرور. نرسل رمزاً لإثبات ملكيته؛ لا يتفعّل
            قبل التأكيد، ولا يتغيّر اسم المستخدم أو أي سجل سابق.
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
                    : "إرسال رمز التأكيد"}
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
      {message && <p role="status">{message}</p>}
    </section>
  );
}
