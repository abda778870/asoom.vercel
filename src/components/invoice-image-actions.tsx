"use client";
import { type RefObject, useEffect, useState } from "react";
import { renderInvoiceImage } from "@/lib/invoice-image";
import { Download, LoaderCircle, MessageCircle, Share2 } from "lucide-react";
import { isConfigured, supabase } from "@/lib/supabase";
import { invoiceGreeting } from "@/lib/invoice-message";
import { whatsappLink } from "@/lib/domain";
import { invoiceImageName } from "@/lib/invoice-layout";

export default function InvoiceImageActions({
  target,
  orderId,
  number,
  phone,
  customerName,
  revision,
  page = 1,
  pageCount = 1,
  notify,
  fileBase,
  documentTitle,
  greeting,
}: {
  target: RefObject<HTMLDivElement | null>;
  orderId?: string;
  number: number;
  phone: string;
  customerName: string;
  revision: string;
  page?: number;
  pageCount?: number;
  notify: (message: string) => void;
  fileBase?: string;
  documentTitle?: string;
  greeting?: string;
}) {
  const [rendered, setRendered] = useState<{
    file: File;
    revision: string;
  } | null>(null);
  const file = rendered?.revision === revision ? rendered.file : null;
  const fileName = fileBase
    ? `${fileBase}${pageCount > 1 ? `-${page}-of-${pageCount}` : ""}.png`
    : invoiceImageName(number, page, pageCount);
  const title = documentTitle || `فاتورة AS-${number}`;
  const greetingText = greeting || invoiceGreeting(customerName, number);
  const noun = orderId ? "الفاتورة" : "الكشف";
  const [error, setError] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const archive = async () => {
    if (!file || !orderId) return;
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
      body.set("caption", `فاتورة AS-${number} — صفحة ${page} من ${pageCount}`);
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
  const [previewData, setPreview] = useState<{
    file: File;
    url: string;
  } | null>(null);
  const preview = file && previewData?.file === file ? previewData.url : "";
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setRendered(null);
    setError(false);
    setFallback(false);
    const render = async () => {
      try {
        await document.fonts.ready;
        const element = target.current;
        if (!element) throw new Error("missing invoice");
        const blob = await renderInvoiceImage(element, controller.signal);
        if (alive)
          setRendered({
            file: new File([blob], fileName, { type: "image/png" }),
            revision,
          });
      } catch {
        if (alive) setError(true);
      }
    };
    void render();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [target, fileName, revision, attempt]);
  useEffect(() => {
    if (!file) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const download = () => {
    if (!preview) return;
    const link = document.createElement("a");
    link.href = preview;
    link.download = fileName;
    link.click();
    notify(`تم طلب تنزيل صورة ${noun}`);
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
        title: `ASOOM WORLDS · ${title}`,
      });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setFallback(true);
    } finally {
      setSharing(false);
    }
  };
  return (
    <div className="invoice-image-actions">
      {pageCount > 1 && (
        <p className="info-banner">
          التنزيل والمشاركة والأرشفة للصفحة المعروضة فقط: {page} من {pageCount}.
          باقي المنتجات في الصفحات الأخرى؛ لم تُحذف أي تفاصيل.
        </p>
      )}
      {isConfigured && orderId && (
        <button
          className="btn secondary"
          disabled={!file || archiving}
          onClick={() => void archive()}
        >
          {archiving ? "جارٍ الأرشفة…" : "أرشفة صورة الفاتورة في تليجرام"}
        </button>
      )}
      <div className="invoice-send-steps">
        <h4>إرسال {noun} للعميل — بدون ربط واتساب</h4>
        <p className="form-note">
          الخطوة الأولى: افتحي رسالة الترحيب الجاهزة واضغطي «إرسال» داخل واتساب.
          بعدها ارجعي هنا لتنزيل صورة الفاتورة وفتح نفس المحادثة.
        </p>
        <a
          className="btn whatsapp"
          href={whatsappLink(phone, greetingText)}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle size={17} />
          ١. فتح رسالة الترحيب للعميل
        </a>
        <p className="invoice-greeting-preview">{greetingText}</p>
        <a
          className={`btn secondary ${!preview ? "disabled" : ""}`}
          aria-disabled={!preview}
          href={whatsappLink(phone, "")}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (!preview) {
              event.preventDefault();
              return;
            }
            download();
          }}
        >
          {" "}
          <Download size={17} />
          ٢. تنزيل الصورة وفتح نفس المحادثة
        </a>
        <p className="form-note">
          اختاري الصورة المنزّلة من 📎 داخل المحادثة ثم أرسليها. إن لم يُكمل جهازك
          التنزيل أثناء فتح واتساب، استخدمي زر «حفظ الفاتورة كصورة» أدناه أولاً.
          للحفاظ على الوضوح اختاري «مستند / ملف» عند إرفاق PNG، بدلاً من إرساله
          كصورة عادية يضغطها واتساب. وإذا أرسلتيها كصورة فاختاري HD إن ظهر. لا
          نرسل الرسالة أو الصورة تلقائياً.
        </p>
      </div>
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
          {sharing ? "جارٍ فتح المشاركة…" : `مشاركة ${noun} كصورة`}
        </button>
        <button className="btn secondary" disabled={!file} onClick={download}>
          <Download size={17} />
          حفظ {noun} كصورة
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
          aria-label={`بدائل مشاركة صورة ${noun}`}
        >
          <p>
            هذا المتصفح لا يتيح مشاركة ملف الصورة مباشرة. احفظي الصورة ثم
            أرفقيها في محادثة العميل؛ رابط واتساب لا يستطيع إرفاق ملف تلقائياً.
          </p>
          {preview && <img src={preview} alt={`معاينة ${title}`} width={240} />}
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
