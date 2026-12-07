"use client";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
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
  exportControls,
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
  exportControls?: ReactNode;
}) {
  const [rendered, setRendered] = useState<{
    file: File;
    url: string;
    revision: string;
  } | null>(null);
  const ready = rendered?.revision === revision ? rendered : null;
  const file = ready?.file,
    preview = ready?.url;
  const fileName = fileBase
    ? `${fileBase}${pageCount > 1 ? `-${page}-of-${pageCount}` : ""}.png`
    : invoiceImageName(number, page, pageCount);
  const title = documentTitle || `فاتورة AS-${number}`,
    noun = orderId ? "الفاتورة" : "الكشف";
  const greetingText = greeting || invoiceGreeting(customerName, number);
  const [error, setError] = useState(false),
    [fallback, setFallback] = useState(false),
    [sharing, setSharing] = useState(false),
    [archiving, setArchiving] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true,
      url: string | undefined;
    const controller = new AbortController();
    setRendered(null);
    setError(false);
    setFallback(false);
    void (async () => {
      try {
        const element = target.current;
        if (!element) throw new Error("missing invoice");
        const blob = await renderInvoiceImage(element, controller.signal);
        if (!alive) return;
        const file = new File([blob], fileName, { type: "image/png" });
        url = URL.createObjectURL(file);
        setRendered({ file, url, revision });
      } catch {
        if (alive) setError(true);
      }
    })();
    return () => {
      alive = false;
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [target, fileName, revision, attempt]);
  const download = () => {
    if (!preview) return;
    const link = document.createElement("a");
    link.href = preview;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };
  const archive = async () => {
    if (!file || !orderId) return;
    setArchiving(true);
    try {
      if (file.size > 2097152)
        throw new Error("صورة الفاتورة أكبر من 2 ميجابايت؛ شاركيها من الجهاز.");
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
  const share = async () => {
    if (!file) return;
    if (!navigator.share || !navigator.canShare?.({ files: [file] })) {
      setFallback(true);
      return;
    }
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
    <section
      className="invoice-image-actions document-delivery"
      aria-label={`حفظ وإرسال ${noun}`}
    >
      <h4>حفظ وإرسال {noun}</h4>
      {pageCount > 1 && (
        <p className="form-note">
          الصورة: الصفحة {page} من {pageCount}. ملف PDF: جميع الصفحات.
        </p>
      )}
      <div className="invoice-send-steps">
        <a
          className={`btn whatsapp ${!preview ? "disabled" : ""}`}
          aria-disabled={!preview}
          href={whatsappLink(phone, greetingText)}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (!preview) {
              event.preventDefault();
              return;
            }
            // No generation, fetch, timer or app confirmation on this click.
            // Start the already-prepared download before the same customer chat opens.
            download();
          }}
        >
          {!file && !error ? (
            <LoaderCircle className="spin" size={17} />
          ) : (
            <MessageCircle size={17} />
          )}
          {file ? "تنزيل الصورة وفتح واتساب" : "جارٍ تجهيز الصورة…"}
        </a>
        <button className="btn secondary" disabled={!file} onClick={download}>
          <Download size={17} />
          حفظ {noun} كصورة
        </button>
      </div>
      {exportControls}
      <p className="form-note document-delivery-note">
        الصورة تُجهّز مسبقاً؛ الزر يبدأ تنزيلها ويفتح محادثة {customerName}. أرفقي
        الصورة أو PDF من 📎 كمستند للحفاظ على الوضوح. الإرسال يدوي.
      </p>
      {error && (
        <div role="alert" className="info-banner">
          <p>
            تعذر تجهيز صورة {noun}. تحققي من تحميل صور المنتجات ثم أعيدي
            المحاولة.
          </p>
          <button
            className="btn secondary"
            onClick={() => setAttempt((value) => value + 1)}
          >
            إعادة تجهيز الصورة
          </button>
        </div>
      )}
      <details className="document-extra-actions">
        <summary>خيارات إضافية</summary>
        <div className="button-row">
          <a
            className="btn secondary"
            href={whatsappLink(phone, greetingText)}
            target="_blank"
            rel="noreferrer"
          >
            <MessageCircle size={17} />
            فتح رسالة الترحيب للعميل
          </a>
          <button
            className="btn secondary"
            disabled={!file || sharing}
            onClick={() => void share()}
          >
            <Share2 size={17} />
            {sharing ? "جارٍ فتح المشاركة…" : `مشاركة ${noun} كصورة`}
          </button>
          {isConfigured && orderId && (
            <button
              className="btn secondary"
              disabled={!file || archiving}
              onClick={() => void archive()}
            >
              {archiving ? "جارٍ الأرشفة…" : "أرشفة صورة الفاتورة في تليجرام"}
            </button>
          )}
        </div>
        <p className="invoice-greeting-preview">{greetingText}</p>
        <p className="form-note">
          إذا ظهر تأكيد التنزيل فهو من المتصفح أو الجهاز ولا يمكن للموقع إلغاؤه.
          مشاركة الجهاز اختيارية وقد تطلب اختيار المحادثة.
        </p>
      </details>
      {fallback && file && (
        <div
          className="invoice-share-fallback"
          role="region"
          aria-label={`بدائل مشاركة صورة ${noun}`}
        >
          <p>
            المشاركة المباشرة غير متاحة هنا. احفظي الصورة ثم أرفقيها داخل محادثة
            العميل.
          </p>
          <button className="btn secondary" onClick={download}>
            تنزيل الصورة للإرفاق
          </button>
        </div>
      )}
    </section>
  );
}
