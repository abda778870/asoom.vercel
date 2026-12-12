"use client";
import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, Send, ShieldCheck } from "lucide-react";
import { isConfigured, supabase } from "@/lib/supabase";

type Status = {
  configured: boolean;
  source: "settings" | "environment" | "none";
  chatId: string;
  verifiedAt: string | null;
  migrationRequired: boolean;
};
export default function TelegramSettings({
  pendingImages,
}: {
  pendingImages?: number;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(isConfigured);
  const [message, setMessage] = useState("");
  const request = useCallback(
    async (body?: Record<string, string>): Promise<Status> => {
      const session = (await supabase?.auth.getSession())?.data.session;
      if (!session)
        throw new Error("سجّلي الدخول بحساب الأدمن لحفظ ربط البوت على الخادم.");
      const response = await fetch("/api/integrations/telegram", {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: "no-store",
      });
      const result = await response.json().catch(() => {
        throw new Error("تعذر الاتصال بخدمة إعدادات البوت.");
      });
      if (!response.ok) throw new Error(result.error || "تعذر حفظ الربط");
      return result;
    },
    [],
  );
  useEffect(() => {
    if (!isConfigured) return;
    let alive = true;
    request()
      .then((result) => {
        if (alive) {
          setStatus(result);
          setChatId(result.chatId);
        }
      })
      .catch((e) => {
        if (alive) setMessage((e as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [request]);
  const run = async (action: "save" | "test") => {
    setBusy(true);
    setMessage("");
    try {
      const result = await request(
        action === "save" ? { action, token, chatId } : { action },
      );
      setStatus(result);
      setToken("");
      setMessage(
        action === "save"
          ? "تم حفظ الربط المشفّر وأكد تليجرام إرسال رسالة الاختبار. هذه ليست نسخة احتياطية."
          : "أكد تليجرام إرسال رسالة الاختبار. راجعي المحادثة المحددة.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="telegram-settings"
      aria-labelledby="telegram-settings-title"
    >
      <div className="section-head">
        <div>
          <h3 id="telegram-settings-title">
            <Send size={20} /> ربط بوت تليجرام
          </h3>
          <p>
            احفظي البوت مرة واحدة لحفظ الملفات في تليجرام بدل مساحة Supabase.
          </p>
        </div>
        <span
          className={`badge ${status?.configured ? "completed" : "pending"}`}
        >
          {loading
            ? "جارٍ التحقق…"
            : status?.configured
              ? "إعدادات محفوظة"
              : "غير مربوط"}
        </span>
      </div>
      {!isConfigured ? (
        <div className="info-banner">
          <ShieldCheck size={22} />
          <p>
            ربط البوت يحتاج اتصال Supabase وتسجيل الدخول بحساب الأدمن. لا نحفظ
            التوكن داخل المتصفح.
          </p>
        </div>
      ) : (
        <>
          <p className="form-note">
            أنشئي البوت عبر BotFather، ثم افتحي محادثته واضغطي Start. للقناة،
            أضيفي البوت مشرفاً مع صلاحية إرسال الرسائل والملفات. استخدمي Chat ID
            للمحادثة الخاصة أو @channel للقناة العامة.
          </p>
          {status?.migrationRequired && (
            <p role="alert" className="form-error">
              شغّلي ملف 002_telegram_settings.sql في SQL Editor في Supabase
              لتفعيل الحفظ الآمن.
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run("save");
            }}
          >
            <div className="form-grid">
              <label>
                توكن البوت
                <input
                  name="telegramToken"
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  maxLength={230}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    status?.configured
                      ? "اتركيه فارغاً للإبقاء على التوكن المحفوظ"
                      : "123456789:…"
                  }
                  required={!status?.configured}
                  disabled={busy || loading}
                />
              </label>
              <label>
                معرّف المحادثة أو القناة
                <input
                  name="telegramChatId"
                  dir="ltr"
                  autoComplete="off"
                  maxLength={65}
                  value={chatId}
                  onChange={(e) => setChatId(e.target.value)}
                  placeholder="-1001234567890 أو @channel"
                  required
                  disabled={busy || loading}
                />
              </label>
            </div>
            <p className="form-note">
              التوكن مشفّر على الخادم ولا يُعاد عرضه أو تضمينه في الفواتير أو
              تصدير JSON. حفظ الربط يرسل رسالة اختبار إلى المحادثة المحددة.
            </p>
            <div className="button-row">
              <button
                className="btn primary"
                disabled={busy || loading || status?.migrationRequired}
              >
                {busy ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <ShieldCheck size={17} />
                )}{" "}
                حفظ واختبار الربط
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busy || loading || !status?.configured}
                onClick={() => void run("test")}
              >
                اختبار الربط المحفوظ
              </button>
            </div>
          </form>
          {status?.verifiedAt && (
            <p className="form-note">
              آخر اختبار محفوظ:{" "}
              {new Date(status.verifiedAt).toLocaleString("ar", {
                timeZone: "Asia/Aden",
              })}
            </p>
          )}
        </>
      )}
      <p className="form-note">
        احتفظي بنفس البوت ورسائل الأرشيف؛ مراجع الملفات مرتبطة به. لا يمكن
        استعادة صورة حُذفت من تليجرام من النص وحده. الملفات الجديدة لا تُرفع إلى
        Supabase Storage.
      </p>
      {pendingImages !== undefined && (
        <p className="form-note">
          مرفقات قديمة تحتاج نقلاً أو إزالة نسخة Storage: {pendingImages}
        </p>
      )}
      {message && (
        <p role="status" className="form-note telegram-message">
          {message}
        </p>
      )}
      <div className="info-banner">
        <ShieldCheck size={22} />
        <div>
          <strong>النسخ اليومي المشفّر منفصل عن اختبار البوت</strong>
          <p>
            الربط وحده لا يشغّل النسخ اليومي. يحتاج إعداد مهمة النسخ مرة واحدة:
            SUPABASE_DB_URL وكلمة تشفير BACKUP_ENCRYPTION_PASSWORD في أسرار
            المستودع، مع APP_URL وCRON_SECRET للوصول الآمن إلى البوت المحفوظ
            هنا. المهمة تقرأ الربط الحالي تلقائياً؛ لا تحتاجين نسخ توكن البوت إلى
            المستودع. تنزيل JSON أعلاه يدوي ولا يتضمن ملفات الصور أو حسابات
            الدخول.
          </p>
        </div>
      </div>
    </section>
  );
}
