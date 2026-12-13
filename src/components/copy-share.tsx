"use client";
import { useState } from "react";
/** Explicit user gestures only. Secret links remain visible for manual copy when clipboard access is denied. */
export default function CopyShare({
  text,
  label = "نسخ",
  share = false,
  privateLink = false,
}: {
  text: string;
  label?: string;
  share?: boolean;
  privateLink?: boolean;
}) {
  const [notice, setNotice] = useState(""),
    [manual, setManual] = useState(false);
  return (
    <div className="copy-share">
      <div className="ops-actions">
        <button
          type="button"
          className="btn secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setNotice("تم النسخ.");
            } catch {
              setManual(true);
              setNotice("لم يسمح المتصفح بالنسخ؛ حددي النص وانسخيه يدويًا.");
            }
          }}
        >
          {label}
        </button>
        {share && (
          <>
            <button
              type="button"
              className="btn secondary"
              onClick={async () => {
                if (!navigator.share) {
                  setManual(true);
                  setNotice(
                    "المشاركة المباشرة غير متاحة؛ انسخي النص أو استخدمي واتساب.",
                  );
                  return;
                }
                try {
                  await navigator.share({ text });
                  setNotice("أُغلقت نافذة المشاركة؛ لا نعتبر ذلك تأكيد إرسال.");
                } catch (e) {
                  if ((e as Error).name !== "AbortError")
                    setNotice("تعذرت المشاركة؛ يمكنك النسخ أو فتح واتساب.");
                }
              }}
            >
              مشاركة
            </button>
            <a
              className="btn secondary"
              href={"https://wa.me/?text=" + encodeURIComponent(text)}
              target="_blank"
              rel="noopener noreferrer"
            >
              واتساب — إرسال يدوي
            </a>
          </>
        )}
      </div>
      {privateLink && <small>رابط سري؛ شاركيه مع صاحبته فقط.</small>}
      {notice && <p role="status">{notice}</p>}
      {manual && (
        <textarea
          readOnly
          aria-label="النص للنسخ اليدوي"
          value={text}
          onFocus={(e) => e.currentTarget.select()}
          rows={3}
          dir="auto"
        />
      )}
    </div>
  );
}
