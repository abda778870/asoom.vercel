"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { realEmail, authFeedback } from "@/lib/auth-feedback";
import type { Profile } from "@/lib/domain";

export default function AccountSecurity({ profile }: { profile: Profile }) {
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
        <p className="form-note">
          العنوان التقني لا يستقبل الرسائل. لتفادي تعطيل الحساب أو تجاوز إثبات
          ملكية البريد، اطلبي من الأدمن دعوة حساب ببريدك الحقيقي ونقل صلاحياتك
          إليه. الحساب القديم وسجلاته لا تُحذف. لا ندّعي تفعيل بريد استرداد لهذا
          الحساب.
        </p>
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
