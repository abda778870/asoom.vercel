"use client";
import { useState } from "react";
import { Download, UploadCloud, ShieldCheck, LoaderCircle } from "lucide-react";
import { isConfigured, supabase } from "@/lib/supabase";
type Preview = {
  fileHash: string;
  targetHost: string;
  createdAt: string;
  counts: Record<string, number>;
  botIds: string[];
};
export default function RecoverySettings() {
  const [password, setPassword] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = async (path: string, body?: FormData) => {
    const session = (await supabase?.auth.getSession())?.data.session;
    if (!session) throw new Error("سجّلي الدخول بالأدمن أولاً");
    const response = await fetch(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}` },
      body,
      cache: "no-store",
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || "تعذر إكمال العملية");
    }
    return response;
  };
  const run = async (action: "export" | "preview" | "restore" | "migrate") => {
    setBusy(true);
    setMessage("");
    try {
      if (action === "migrate") {
        const result = await (
          await request("/api/backup/migrate-media")
        ).json();
        setMessage(
          `نُقل مع تأكيد تليجرام: ${result.migrated} · متبقٍ: ${result.remaining} · لم يكتمل: ${result.failed}. كرّري النقل حتى يصبح المتبقي صفراً. لا نحذف نسخة Supabase قبل حفظ مرجع الملف في تليجرام.`,
        );
        return;
      }
      const body = new FormData();
      body.set("action", action);
      body.set("password", password);
      if (action === "export") body.set("sendTelegram", "true");
      else {
        if (!file) throw new Error("اختاري ملف النسخة أولاً");
        body.set("file", file);
      }
      if (action === "restore") {
        body.set("confirmation", confirmation);
        body.set("fileHash", preview?.fileHash || "");
      }
      const response = await request("/api/backup", body);
      if (action === "export") {
        const url = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = url;
        link.download = `asoom-recovery-${new Date().toISOString().slice(0, 10)}.asoom`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setPassword("");
        setPreview(null);
        setMessage(
          response.headers.get("X-Telegram-Delivered") === "true"
            ? "تم تنزيل نسخة الاسترجاع المشفرة وأكد تليجرام استلام نسخة منها. احتفظي بكلمة التشفير خارج تليجرام."
            : "تم تنزيل نسخة الاسترجاع المشفرة، لكن لم يؤكد تليجرام استلامها. احتفظي بالملف محلياً وراجعي ربط البوت.",
        );
      } else if (action === "preview") setPreview(await response.json());
      else {
        setPassword("");
        setPreview(null);
        setMessage(
          "اكتمل الاسترجاع. حدّثي الصفحة، ثم اربطي البوت الأصلي نفسه لعرض المرفقات. حساب الأدمن الحالي باقٍ؛ أعيدي إنشاء حسابات الفريق.",
        );
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="telegram-settings recovery-settings"
      aria-labelledby="recovery-title"
    >
      <h3 id="recovery-title">
        <ShieldCheck size={20} /> النسخ المشفّر والاسترجاع إلى قاعدة جديدة
      </h3>
      <p className="form-note">
        Supabase يحتفظ بالسجلات ومراجع تليجرام فقط؛ الصور والسندات ليست داخل
        النسخة ولا تُرفع إلى Storage. نسخة الاسترجاع تحفظ المراجع الدائمة لتعود
        المرفقات عند ربط البوت الأصلي. لا تشمل كلمات مرور الحسابات أو مفاتيح
        الاتصال.
      </p>
      {!isConfigured ? (
        <p className="info-banner">
          هذه الخاصية تتطلب Supabase وحساب الأدمن. تصدير البيانات المحلية أعلاه
          ليس نسخة استرجاع سحابية.
        </p>
      ) : (
        <>
          <label>
            كلمة تشفير النسخة
            <input
              name="recoveryPassword"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setPreview(null);
                setConfirmation("");
              }}
              disabled={busy}
            />
          </label>
          <p className="form-note">
            12 حرفاً على الأقل. احتفظي بها في مكان مستقل؛ لا يمكن الاسترجاع
            بدونها. الحد من الواجهة 3 ميجابايت للملف المشفّر؛ النسخ الأكبر تُستعاد
            بأداة pg_restore.
          </p>
          <button
            className="btn primary"
            disabled={busy || password.length < 12}
            onClick={() => void run("export")}
          >
            {busy ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Download size={17} />
            )}
            إنشاء نسخة استرجاع وإرسالها لتليجرام
          </button>
          <hr />
          <h4>استرجاع بعد تعطل قاعدة البيانات</h4>
          <ol className="form-note">
            <li>
              أنشئي مشروع Supabase جديداً وطبّقي الترحيلات 001 ثم 002 ثم 003،
              وأنشئي حساب الأدمن وملف صلاحياته.
            </li>
            <li>
              غيّري متغيرات الاتصال ومفتاح الخادم في Vercel إلى المشروع الجديد ثم
              أعيدي النشر. لا تضعي كلمة مرور قاعدة البيانات في المتصفح.
            </li>
            <li>
              نزّلي ملف .asoom من محادثة البوت، واختاريه هنا وأدخلي كلمة تشفيره
              ثم عاينيه. الاسترجاع إلى قاعدة فارغة فقط.
            </li>
            <li>
              بعد الاسترجاع اربطي نفس البوت الأصلي. أسماء منفذي العمليات
              التاريخية تبقى، لكن حسابات الفريق تحتاج إعادة إنشاء؛ لا نسترجع
              جلسات الدخول أو الأسرار.
            </li>
          </ol>
          <label>
            ملف الاسترجاع المشفّر
            <input
              name="recoveryFile"
              type="file"
              accept=".asoom,application/octet-stream"
              disabled={busy}
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setPreview(null);
                setConfirmation("");
              }}
            />
          </label>
          <button
            className="btn secondary"
            disabled={busy || !file || password.length < 12}
            onClick={() => void run("preview")}
          >
            <UploadCloud size={17} />
            معاينة النسخة دون تغيير البيانات
          </button>
          {preview && (
            <div className="info-banner recovery-preview">
              <div>
                <strong>معاينة النسخة المشفرة</strong>
                <p>
                  تاريخ النسخة:{" "}
                  {new Date(preview.createdAt).toLocaleString("ar")}
                </p>
                <p>
                  عملاء: {preview.counts.customers} · طلبات:{" "}
                  {preview.counts.orders} · دفعات: {preview.counts.payments} ·
                  مراجع مرفقات: {preview.counts.media}
                </p>
                <p>
                  الوجهة: <bdi>{preview.targetHost}</bdi>
                </p>
                <label>
                  اكتبي اسم الوجهة لتأكيد الاسترجاع
                  <input
                    name="recoveryConfirmation"
                    dir="ltr"
                    autoComplete="off"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    disabled={busy}
                  />
                </label>
                <button
                  className="btn primary"
                  disabled={busy || confirmation !== preview.targetHost}
                  onClick={() => void run("restore")}
                >
                  استرجاع إلى القاعدة الفارغة
                </button>
              </div>
            </div>
          )}
          <hr />
          <h4>المرفقات القديمة في Supabase</h4>
          <p className="form-note">
            الرفع الجديد يذهب إلى تليجرام مباشرة. للمرفقات القديمة فقط، ينقل هذا
            الزر ملفين في كل محاولة، ويسجّل مرجعهما ثم يحذف نسخة Storage بعد
            تأكيد الاستلام. لا تفقدي البوت أو رسائل الأرشيف.
          </p>
          <button
            className="btn secondary"
            disabled={busy}
            onClick={() => void run("migrate")}
          >
            نقل دفعة مرفقات قديمة وتوفير المساحة
          </button>
        </>
      )}
      {message && (
        <p role="status" className="form-note telegram-message">
          {message}
        </p>
      )}
    </section>
  );
}
