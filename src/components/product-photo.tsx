"use client";
import { useState } from "react";
import { Package } from "lucide-react";

export default function ProductPhoto({
  src,
  name,
  large = false,
}: {
  src?: string | null;
  name: string;
  large?: boolean;
}) {
  const [failed, setFailed] = useState("");
  const safe =
    src &&
    (/^\/(?![\\/])/.test(src) ||
      /^data:image\/(?:jpeg|png|webp);base64,/.test(src));
  return (
    <span className={large ? "order-photo large" : "order-photo"}>
      {safe && failed !== src ? (
        <img
          src={src}
          referrerPolicy="no-referrer"
          alt={name}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(src)}
        />
      ) : (
        <Package
          size={21}
          aria-label={failed ? "تعذر عرض الصورة" : "منتج بدون صورة"}
        />
      )}
    </span>
  );
}
