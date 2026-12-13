"use client";
import { useEffect, useState } from "react";
import { smartApi } from "@/lib/intake/admin-api";
import type { LibraryEntry } from "@/lib/operations/product-intelligence";
import CopyShare from "./copy-share";
export default function IntelligenceLibrary({
  production,
}: {
  production: boolean;
}) {
  const [query, setQuery] = useState(""),
    [offset, setOffset] = useState(0),
    [result, setResult] = useState<{
      count: number;
      entries: LibraryEntry[];
      next: number | null;
    }>(),
    [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    const timer = setTimeout(() => {
      smartApi<{ count: number; entries: LibraryEntry[]; next: number | null }>(
        production,
        `intelligence/library?q=${encodeURIComponent(query)}&offset=${offset}`,
      )
        .then((r) => {
          if (mounted) {
            setResult(r);
            setError("");
          }
        })
        .catch((e) => {
          if (mounted) setError(e.message);
        });
    }, 250);
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  }, [production, query, offset]);
  return (
    <section className="panel product-history">
      <h3>المكتبة الذكية — بيانات المنتجات والمطابقات</h3>
      <p>
        تتحدث عند تحليل الاستقبال، وتبحث في الروابط والأكواد والخصائص. تُراجع
        المطابقات عند الاستقبال ولا تُدمج المنتجات أو تنقل الأسعار القديمة
        تلقائيًا.
      </p>
      <label>
        ابحثي في المكتبة الذكية
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOffset(0);
          }}
        />
      </label>
      <p>{result?.count ?? "…"} نتيجة</p>
      <div className="operations-destinations">
        {result?.entries.map((e) => (
          <article className="intake-reference" key={e.key}>
            <h4>{e.name || e.sku || "منتج دون اسم مؤكد"}</h4>
            <p>
              {e.category} · {e.sku} · المقاس {e.size || "غير متوفر"} · اللون{" "}
              {e.color || "غير متوفر"}
            </p>
            <p>
              {e.referencePrice
                ? `مرجع سابق: ${e.referencePrice} ${e.referenceCurrency} — ليس سعر اليوم أو فاتورة`
                : "لا يوجد سعر مرجعي مؤكد"}
            </p>
            {e.url && (
              <a
                className="btn secondary"
                href={e.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                فتح رابط المورد
              </a>
            )}
            <CopyShare
              text={[e.name, e.sku, e.size, e.color, e.url]
                .filter(Boolean)
                .join(" · ")}
              label="نسخ بيانات المنتج"
            />
          </article>
        ))}
      </div>
      <div className="ops-actions">
        <button
          className="btn secondary"
          disabled={!offset}
          onClick={() => setOffset(Math.max(0, offset - 24))}
        >
          السابق
        </button>
        <button
          className="btn secondary"
          disabled={result?.next == null}
          onClick={() => setOffset(result!.next!)}
        >
          التالي
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
