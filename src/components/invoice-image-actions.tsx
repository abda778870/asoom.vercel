"use client";
import { type RefObject, useEffect, useState, useRef } from "react";
import { toBlob } from "html-to-image";
import { Download, LoaderCircle, MessageCircle, Share2 } from "lucide-react";
import { isConfigured, supabase } from "@/lib/supabase";
import { whatsappLink } from "@/lib/domain";

export default function InvoiceImageActions({
  target,
  orderId,
  number,
  phone,
  revision,
  notify,
}: {
  target: RefObject<HTMLDivElement | null>;
  orderId: string;
  number: number;
  phone: string;
  revision: string;
  notify: (message: string) => void;
}) {
  const directLock = useRef(false);
  const [accepted, setAccepted] = useState(false);
  const [direct, setDirect] = useState(false),
    [sending, setSending] = useState(false);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const session = (await supabase?.auth.getSession())?.data.session;
        if (!session) return;
        const response = await fetch("/api/invoices/whatsapp", {
          headers: { Authorization: `Bearer ${session.access_token}` },
        });
        const result = await response.json();
        if (alive && response.ok) setDirect(result.configured === true);
      } catch {
        /* Manual image sharing remains available. */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  const sendDirect = async () => {
    if (!file || directLock.current) return;
    if (
      !confirm(
        `إرسال صورة الفاتورة إلى رقم العميل ${phone} عبر رقم واتساب العمل؟ أكّدي موافقته على المراسلة وأنه راسل رقم العمل خلال آخر 24 ساعة. قد تنطبق رسوم وشروط Meta.`,
      )
    )
      return;
    directLock.current = true;
    setSending(true);
    try {
      const session = (await supabase?.auth.getSession())?.data.session;
      if (!session) throw new Error("تسجيل الدخول مطلوب");
      const body = new FormData();
      body.set("file", file);
      body.set("orderId", orderId);
      body.set("consent", "true");
      const response = await fetch("/api/invoices/whatsapp", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      });
      const result = await response.json();
      if (!response.ok || result.accepted !== true)
        throw new Error(result.error || "لم يتأكد إرسال الفاتورة");
      setAccepted(true);
      notify(
        "قبل واتساب صورة الفاتورة لرقم العميل؛ هذا ليس تأكيد وصولها أو قراءتها.",
      );
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : "لم يتأكد الإرسال؛ راجعي المحادثة قبل المحاولة مجدداً.",
      );
    } finally {
      directLock.current = false;
      setSending(false);
    }
  };
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const archive = async () => {
    if (!file) return;
    setArchiving(true);
    try {
      if (file.size > 2097152)
        throw new Error(
          "صورة الفاتورة أكبر من 2 ميجابايت؛ شاركيها من الجهاز أو قلّلي حجم المرفق.",
        );
      const session = (await supabase?.auth.getSession())?.data.session;
      if (!session) throw new Error("تسجيل الدخول مطلوب");
      const body = new FormData();
      body.set("file", file);
      body.set("purpose", "invoice");
      body.set("orderId", orderId);
      body.set("caption", `فاتورة AS-${number}`);
      const response = await fetch("/api/upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      });
      const result = await response.json();
      if (!response.ok || !result.archived)
        throw new Error(result.error || "لم يؤكد تليجرام استلام الفاتورة");
      notify("أكد تليجرام حفظ صورة الفاتورة. لم تُخزّن في Supabase.");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setArchiving(false);
    }
  };
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    let alive = true;
    setFile(null);
    setAccepted(false);
    setError(false);
    setFallback(false);
    const render = async () => {
      try {
        await document.fonts.ready;
        const element = target.current;
        if (!element) throw new Error("missing invoice");
        await Promise.all(
          Array.from(element.querySelectorAll("img")).map((image) =>
            image.decode(),
          ),
        );
        const blob = await toBlob(element, {
          pixelRatio: 2,
          cacheBust: false,
          backgroundColor: "#fff",
        });
        if (!blob) throw new Error("empty image");
        if (alive)
          setFile(new File([blob], `AS-${number}.png`, { type: "image/png" }));
      } catch {
        if (alive) setError(true);
      }
    };
    void render();
    return () => {
      alive = false;
    };
  }, [target, number, revision, attempt]);
  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const download = () => {
    if (!preview) return;
    const link = document.createElement("a");
    link.href = preview;
    link.download = `AS-${number}.png`;
    link.click();
    notify("تم طلب تنزيل صورة الفاتورة");
  };
  const share = async () => {
    if (!file) return;
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) {
      setFallback(true);
      return;
    }
    // Image is prepared before this click so native sharing retains user activation.
    setSharing(true);
    try {
      await navigator.share({
        files: [file],
        title: `ASOOM WORLDS · فاتورة AS-${number}`,
      });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setFallback(true);
    } finally {
      setSharing(false);
    }
  };
  return (
    <div className="invoice-image-actions">
      {isConfigured && (
        <button
          className="btn secondary"
          disabled={!file || archiving}
          onClick={() => void archive()}
        >
          {archiving ? "جارٍ الأرشفة…" : "أرشفة صورة الفاتورة في تليجرام"}
        </button>
      )}
      <div className="invoice-action-grid">
        <button
          className="btn whatsapp"
          disabled={!direct || !file || sending || accepted}
          onClick={() => void sendDirect()}
        >
          <MessageCircle size={17} />
          {sending ? "جارٍ طلب الإرسال…" : "إرسال الصورة لرقم العميل مباشرة"}
        </button>
        <a
          className="btn secondary"
          href={whatsappLink(phone, "")}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle size={17} />
          فتح واتساب العميل مباشرة
        </a>
      </div>
      {!direct && (
        <p className="form-note">
          لتفعيل إرسال الصورة للرقم دون اختيار جهة اتصال: يحتاج المسؤول ربط
          WhatsApp Business API. رابط المحادثة يفتح رقم العميل، لكنه لا يرفق
          الصورة تلقائياً.
        </p>
      )}
      <div className="invoice-action-grid">
        <button
          className="btn whatsapp"
          disabled={!file || sharing}
          onClick={() => void share()}
        >
          {!file && !error ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <Share2 size={17} />
          )}{" "}
          {sharing ? "جارٍ فتح المشاركة…" : "مشاركة الفاتورة كصورة"}
        </button>
        <button className="btn secondary" disabled={!file} onClick={download}>
          <Download size={17} />
          حفظ الفاتورة كصورة
        </button>
      </div>
      <p className="form-note">
        اختاري واتساب ثم محادثة العميل من نافذة مشاركة الجهاز. لا يُرسل شيء
        تلقائياً قبل تأكيدك.
      </p>
      {error && (
        <div role="alert" className="info-banner">
          <p>
            تعذر تجهيز صورة الفاتورة. تأكدي من تحميل صورة المنتج واتصالك
            بالإنترنت.
          </p>
          <button
            className="btn secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            إعادة تجهيز الصورة
          </button>
        </div>
      )}
      {fallback && file && (
        <div
          className="invoice-share-fallback"
          role="region"
          aria-label="بدائل مشاركة صورة الفاتورة"
        >
          <p>
            هذا المتصفح لا يتيح مشاركة ملف الصورة مباشرة. احفظي الصورة ثم
            أرفقيها في محادثة العميل؛ رابط واتساب لا يستطيع إرفاق ملف تلقائياً.
          </p>
          {preview && (
            <img
              src={preview}
              alt={`معاينة صورة الفاتورة AS-${number}`}
              width={240}
            />
          )}
          <div className="button-row">
            <button className="btn primary" onClick={download}>
              <Download size={17} />
              تنزيل الصورة للإرفاق
            </button>
            <a
              className="btn whatsapp"
              href={whatsappLink(phone, "")}
              target="_blank"
              rel="noreferrer"
            >
              <MessageCircle size={17} />
              فتح محادثة العميل
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
