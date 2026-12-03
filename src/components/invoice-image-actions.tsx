"use client";
import { type RefObject, useEffect, useState } from "react";
import { toBlob } from "html-to-image";
import { Download, LoaderCircle, MessageCircle, Share2 } from "lucide-react";
import { whatsappLink } from "@/lib/domain";

export default function InvoiceImageActions({
  target,
  number,
  phone,
  revision,
  notify,
}: {
  target: RefObject<HTMLDivElement | null>;
  number: number;
  phone: string;
  revision: string;
  notify: (message: string) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState("");
  useEffect(() => {
    let alive = true;
    setFile(null);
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
