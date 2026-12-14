"use client";
import { useState } from "react";
import { LoaderCircle, UploadCloud, X } from "lucide-react";
async function compress(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("اختاري صورة JPG أو PNG أو WebP");
  if (file.size > 15 * 1024 * 1024)
    throw new Error("حجم الصورة يجب أن يكون أقل من 15 ميجابايت");
  const image = await createImageBitmap(file);
  const ratio = Math.min(1, 1400 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * ratio);
  canvas.height = Math.round(image.height * ratio);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.78);
}
export default function ImagePicker({
  value,
  onChange,
  label = "صورة المنتج",
  disabled = false,
}: {
  value?: string;
  onChange: (v: string | undefined) => void;
  label?: string;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <div
      className="image-picker-wrap"
      data-image-processing={busy ? "true" : undefined}
    >
      <span className="field-caption">
        {label} <small>اختياري</small>
      </span>
      {value ? (
        <div className="image-preview">
          <img src={value} alt={label} />
          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => onChange(undefined)}
            aria-label="إزالة الصورة"
          >
            <X size={17} />
          </button>
        </div>
      ) : (
        <label className="image-picker">
          <input
            type="file"
            aria-label={label}
            disabled={disabled || busy}
            accept="image/jpeg,image/png,image/webp"
            onChange={async (e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              if (!file) return;
              setBusy(true);
              setError("");
              try {
                const compressed = await compress(file);
                // A change of order or customer may unmount the original picker.
                if (input.isConnected) onChange(compressed);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                input.value = "";
                setBusy(false);
              }
            }}
          />
          {busy ? (
            <LoaderCircle className="spin" size={25} />
          ) : (
            <UploadCloud size={27} />
          )}
          <strong>{busy ? "جارٍ ضغط الصورة…" : "اضغطي لرفع الصورة"}</strong>
          <span>ضغط تلقائي للحفاظ على المساحة · JPG, PNG, WebP</span>
        </label>
      )}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
