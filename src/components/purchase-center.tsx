"use client";
import { normalizeOrderSearch } from "@/lib/order-query";
import { useCallback, useEffect, useState, useRef } from "react";
import type { AppData } from "@/lib/domain";
import CopyShare from "./copy-share";
import type { PurchaseVariant } from "@/lib/operations/purchase-overview";
export default function PurchaseCenter({
  production,
  data,
  onSelect,
}: {
  production: boolean;
  data: AppData;
  onSelect: (id: string) => void;
}) {
  const [groups, setGroups] = useState<PurchaseVariant[]>([]),
    [message, setMessage] = useState("جارٍ قراءة قائمة الشراء…"),
    [filter, setFilter] = useState("eligible"),
    [query, setQuery] = useState("");
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    try {
      let auth: Record<string, string> = {};
      if (production) {
        const { supabase } = await import("@/lib/supabase");
        const token = (await supabase?.auth.getSession())?.data.session
          ?.access_token;
        if (!token) throw Error("يرجى تسجيل الدخول");
        auth = { Authorization: `Bearer ${token}` };
      }
      const r = await fetch("/api/operations/purchase-overview", {
        headers: auth,
        credentials: "same-origin",
        cache: "no-store",
      });
      const result = await r.json();
      if (!r.ok) throw Error(result.error || "تعذر تحميل الشراء");
      if (request !== sequence.current) return;
      setGroups(result.groups);
      setMessage("");
    } catch (e) {
      if (request === sequence.current) setMessage((e as Error).message);
    }
  }, [production]);
  useEffect(() => {
    void load();
    return () => {
      sequence.current++;
    };
  }, [data, load]);
  const visible = groups
    .filter((g) =>
      normalizeOrderSearch(`${g.name} ${g.sku} ${g.size} ${g.color}`).includes(
        normalizeOrderSearch(query),
      ),
    )
    .map((g) => ({
      ...g,
      owners: g.owners.filter((o) => filter === "all" || o.eligible),
    }))
    .filter((g) => g.owners.length);
  return (
    <section
      className="panel purchase-helper"
      aria-label="تجميع المنتجات للشراء"
    >
      <h2>ماذا نشتري الآن؟</h2>
      <p>
        نجمع العرض فقط عند تطابق كود المنتج والمقاس واللون والعملة. تبقى حصة كل
        عميلة وحجوزاتها مستقلة. الروابط والأسعار المرجعية لا تعني سعر حسابك
        الحالي في SHEIN.
      </p>
      <div className="ops-actions">
        <label>
          عرض{" "}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="eligible">المؤهل للشراء</option>
            <option value="all">الكل مع أسباب التعليق</option>
          </select>
        </label>
        <label>
          بحث{" "}
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="اسم أو مقاس أو كود"
          />
        </label>
        <button className="btn secondary" onClick={() => void load()}>
          تحديث قائمة الشراء
        </button>
      </div>
      {message && <p role="status">{message}</p>}
      {groups.length > 0 && (
        <p role="status">
          {visible.length
            ? `مجموعات المنتجات المعروضة ${visible.length}`
            : "لا توجد نتائج. غيّري البحث أو اعرضي أسباب التعليق."}
        </p>
      )}
      <div className="operations-destinations">
        {visible.map((g) => (
          <article className="intake-reference" key={g.key}>
            <h3>{g.name}</h3>
            <p>
              {g.size && `المقاس: ${g.size}`} · {g.color && `اللون: ${g.color}`}{" "}
              · {g.currency}
            </p>
            <p>
              {g.exact
                ? "تطابق بيانات صريح"
                : "بند مستقل — بيانات المطابقة غير مكتملة"}
            </p>
            <p>
              متاح للحجز:{" "}
              {g.owners
                .filter((o) => o.eligible)
                .reduce((s, o) => s + o.available, 0)}{" "}
              · محجوز ينتظر الشراء:{" "}
              {g.owners.reduce((s, o) => s + o.pendingPurchase, 0)}
            </p>
            {g.url && (
              <a
                className="btn secondary"
                href={g.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                فتح المنتج في SHEIN / المورد
              </a>
            )}
            {g.url && <CopyShare text={g.url} label="نسخ رابط المنتج" share />}
            {g.owners.map((o) => (
              <div key={o.lineId + o.orderId}>
                {data.orders.find((order) => order.id === o.orderId)?.items?.[
                  o.itemIndex
                ]?.imageUrl && (
                  <img
                    src={
                      data.orders.find((order) => order.id === o.orderId)
                        ?.items?.[o.itemIndex]?.imageUrl
                    }
                    alt={g.name}
                    loading="lazy"
                    style={{
                      width: 120,
                      maxWidth: "100%",
                      height: 140,
                      objectFit: "contain",
                    }}
                  />
                )}
                <p>
                  {o.customerName} · #AS-{o.orderNumber} · {o.quantity} قطعة ·
                  مشترى {o.purchased}
                </p>
                <p>
                  صافي بيع حصة العميلة: {o.approvedSaleNet}
                  {!o.eligible && " — راجعي سبب التعليق قبل الحجز"}
                </p>
                <p>
                  سعر مرجعي غير مؤكد: {o.referencePrice}. ليس سعر شراء حسابك
                  الحالي ولا تكلفة مثبتة.
                </p>
                {o.reference.length > 0 && (
                  <p>مراجع المورد المسجلة يدويًا: {o.reference.join("، ")}</p>
                )}
                {o.blockedReason && <p>{o.blockedReason}</p>}
                <button
                  className="btn secondary"
                  onClick={() => onSelect(o.orderId)}
                >
                  متابعة حصة العميلة
                </button>
              </div>
            ))}
          </article>
        ))}
      </div>
      {!message && !visible.length && (
        <p>
          لا توجد بنود مطابقة لهذا العرض. اختاري «الكل» لمعرفة أسباب تعليق
          الطلبات.
        </p>
      )}
      <p>
        تُسجل الكمية ورقم طلب المورد من ملف الطلب أدناه بعد تأكيدك اليدوي. لا
        إضافة تلقائية لسلة SHEIN ولا دفع آلي.
      </p>
    </section>
  );
}
