"use client";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import PasswordInput from "./password-input";
type Status = {
  configured: boolean;
  provider: string;
  user: string;
  from: string;
  verifiedAt: string | null;
  migrationRequired: boolean;
  environmentConfigured: boolean;
};
export default function EmailSettings() {
  const [provider, setProvider] = useState("gmail"),
    [user, setUser] = useState(""),
    [from, setFrom] = useState(""),
    [password, setPassword] = useState(""),
    [testEmail, setTestEmail] = useState(""),
    [busy, setBusy] = useState(false),
    [status, setStatus] = useState<Status | null>(null),
    [message, setMessage] = useState("");
  const lock = useRef(false);
  async function request(body?: Record<string, string>) {
    const session = (await supabase?.auth.getSession())?.data.session;
    if (!session) throw new Error("أعيدي الدخول بحساب إدارة النظام");
    const response = await fetch("/api/integrations/email", {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "تعذر ربط البريد");
    return result;
  }
  useEffect(() => {
    let alive = true;
    void request()
      .then((data: Status) => {
        if (!alive) return;
        setStatus(data);
        setProvider(data.provider);
        setUser(data.user);
        setFrom(data.from);
      })
      .catch((error) => {
        if (alive) setMessage(error.message);
      });
    return () => {
      alive = false;
    };
  }, []);
  async function run(action: "save" | "test") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await request({
        action,
        provider,
        user,
        from,
        password,
        testEmail: testEmail || user,
      });
      setPassword("");
      setMessage(result.message);
      const current = await request().catch(() => null);
      if (current) setStatus(current);
      else
        setMessage(
          `${result.message} تعذر تحديث حالة العرض؛ حدّثي الصفحة قبل إعادة الحفظ.`,
        );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "تعذر الاتصال بالبريد",
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return (
    <section
      className="account-security email-settings"
      aria-label="ربط بريد النظام"
    >
      <h3>بريد النظام — ربط مرة واحدة</h3>
      <p>
        تأكيد بريد الموظف وأكواد استرداد كلمة المرور تُرسل من هنا. لا تحتاجين
        متغيرات Vercel عند حفظ الربط من هذه الشاشة.
      </p>
      {status && (
        <p>
          {status.configured
            ? "يوجد ربط محفوظ ومشفّر — اختبري وصول الرسالة"
            : status.environmentConfigured
              ? "يوجد إعداد سابق في الاستضافة؛ يمكنك اختباره أو حفظ ربط من هنا"
              : "لم يُحفظ ربط بريد بعد"}
        </p>
      )}
      {status?.migrationRequired && (
        <p role="alert">
          تحديث الجداول الخاص بالإعدادات لم يكتمل؛ يلزم تشغيل مسار تحديث قاعدة
          البيانات مرة واحدة، وليس تعديل حسابات الموظفين.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run("save");
        }}
      >
        <label>
          خدمة البريد
          <select
            name="emailProvider"
            value={provider}
            disabled={busy}
            onChange={(event) => {
              setProvider(event.target.value);
              setPassword("");
            }}
          >
            <option value="gmail">
              Gmail — أبسط خيار لحساب يدعم كلمات مرور التطبيقات
            </option>
            <option value="brevo">Brevo</option>
            <option value="resend">Resend</option>
          </select>
        </label>
        <label>
          {provider === "gmail"
            ? "بريد Gmail أو Google Workspace"
            : "اسم دخول SMTP لدى المزود"}
          <input
            name="smtpUser"
            dir="ltr"
            type={provider === "gmail" ? "email" : "text"}
            value={user}
            onChange={(event) => setUser(event.target.value)}
            autoComplete="off"
            required
            maxLength={254}
            disabled={busy}
          />
        </label>
        {provider !== "gmail" && (
          <label>
            بريد المرسل الموثق
            <input
              name="smtpFrom"
              dir="ltr"
              type="email"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              required
              maxLength={254}
              disabled={busy}
            />
          </label>
        )}
        <label>
          {provider === "gmail"
            ? "كلمة مرور التطبيق — ليست كلمة مرور حسابك"
            : "كلمة مرور SMTP / مفتاح SMTP"}
          <PasswordInput
            name="smtpPassword"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            maxLength={512}
            required={!status?.configured}
            disabled={busy}
          />
          <small>
            تُحفظ مشفّرة على الخادم ولا تُعرض بعد الحفظ. اتركيها فارغة للإبقاء على
            المحفوظ لنفس الخدمة واسم الدخول.
          </small>
        </label>
        {provider === "gmail" ? (
          <details>
            <summary>كيف أجهز Gmail بأقل خطوات؟</summary>
            <ol>
              <li>فعّلي التحقق بخطوتين في حساب Google.</li>
              <li>
                افتحي{" "}
                <a
                  href="https://myaccount.google.com/apppasswords"
                  target="_blank"
                  rel="noreferrer"
                >
                  كلمات مرور التطبيقات
                </a>{" "}
                وأنشئي كلمة لتطبيق ASOOM WORLDS.
              </li>
              <li>
                الصقي كلمة التطبيق هنا، ثم احفظي واختبري. لا تستخدمي كلمة مرور
                حساب Google العادية ولا ترسلي كلمة التطبيق في المحادثة.
              </li>
            </ol>
            <p>
              قد لا يتوفر هذا الخيار لبعض الحسابات أو سياسات المؤسسات؛ عندها
              اختاري مزود البريد الآخر. Gmail له حدود إرسال وليس خدمة إرسال بلا
              حدود.
            </p>
          </details>
        ) : (
          <p>
            استخدمي بيانات SMTP من لوحة المزود، وليس مفتاحاً لخدمة أخرى. عنوان
            الخادم والمنفذ نضبطهما تلقائياً للخدمة المختارة.
          </p>
        )}
        <label>
          بريد استلام الاختبار
          <input
            name="smtpTestEmail"
            type="email"
            dir="ltr"
            value={testEmail}
            onChange={(event) => setTestEmail(event.target.value)}
            placeholder={
              provider === "gmail"
                ? "اتركيه فارغاً لاستخدام بريدك أعلاه"
                : "بريدك الذي تستلمين عليه الاختبار"
            }
            maxLength={254}
            disabled={busy}
          />
        </label>
        <div className="button-row">
          <button
            className="btn primary"
            disabled={busy || status?.migrationRequired}
          >
            {busy ? "جارٍ الاختبار…" : "حفظ الربط وإرسال اختبار"}
          </button>
          <button
            type="button"
            className="btn secondary"
            disabled={
              busy || (!status?.configured && !status?.environmentConfigured)
            }
            onClick={() => void run("test")}
          >
            اختبار الربط المحفوظ
          </button>
        </div>
      </form>
      {message && <p role="status">{message}</p>}
      <p className="form-note">
        نجاح الاختبار يعني قبول الخدمة للرسالة؛ راجعي الوارد وSpam للتأكد من
        التسليم. لا يغيّر الاختبار كلمة مرور أي حساب.
      </p>
    </section>
  );
}
