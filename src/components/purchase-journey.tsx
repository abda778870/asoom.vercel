"use client";
import { useEffect, useState } from "react";
import { smartApi } from "@/lib/intake/admin-api";
import type { PurchaseJourney } from "@/lib/operations/purchase-journey";
import type {
  PurchaseVariant,
  PurchaseOwner,
} from "@/lib/operations/purchase-overview";
import type { Order } from "@/lib/domain";
import ProductPhoto from "./product-photo";
import CopyShare from "./copy-share";
type Queue = {
  rows: { id: string; group: PurchaseVariant; owner: PurchaseOwner }[];
  saved: PurchaseJourney;
};
export default function PurchaseJourneyScreen({
  production,
  orders = [],
  onSelect,
}: {
  orders?: Order[];
  production: boolean;
  onSelect: (orderId: string) => void;
}) {
  const [data, setData] = useState<Queue>(),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  async function load() {
    setBusy(true);
    try {
      setData(await smartApi(production, "purchase-journey"));
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, [production]);
  const index = data
      ? Math.max(
          0,
          data.rows.findIndex((r) => r.id === data.saved.currentId),
        )
      : 0,
    current = data?.rows[index];
  const order = orders.find((o) => o.id === current?.owner.orderId);
  async function move(next: number, review = false) {
    if (!data || !current || !data.rows[next]) return;
    setBusy(true);
    try {
      const result = await smartApi<{ saved: PurchaseJourney }>(
        production,
        "purchase-journey",
        "POST",
        {
          operationId: crypto.randomUUID(),
          version: data.saved.version,
          currentId: data.rows[next].id,
          ...(review ? { reviewedId: current.id } : {}),
        },
      );
      setData({ ...data, saved: result.saved });
      setMessage("تم حفظ موضع المتابعة.");
    } catch (e) {
      setMessage((e as Error).message + " — حدّثي القائمة قبل المتابعة.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="panel purchase-helper"
      aria-label="مسار شراء SHEIN المتتابع"
    >
      <h2>منتج واحد في كل خطوة</h2>
      <p>راجعي كل منتج في حساب شي إن. المراجعة لا تؤكد الشراء.</p>
      <button
        className="btn secondary"
        onClick={() => void load()}
        disabled={busy}
      >
        تحديث القائمة
      </button>
      <details className="desktop-helper">
        <summary>أدوات الكمبيوتر الاختيارية</summary>
        <p>
          ترحيل السلة الآلي غير مفعّل أو مختبر. نزّلي قائمة من الخادم للطلبات
          المعتمدة والمدفوعة، ثم استورديها في الإضافة المحلية. لا تُنقل أسماء
          العميلات أو هواتفهن أو جلسة SHEIN. المساعد يحفظ مراجعتك على هذا الجهاز
          فقط ولا يثبت شراءً أو يحجز كمية؛ أعيدي التحقق من النظام قبل الشراء.
        </p>
        <a
          className="btn secondary"
          href="/downloads/asoom-shein-connect.zip"
          download
        >
          تنزيل إضافة ASOOM SHEIN CONNECT ودليلها
        </a>
        <button
          className="btn secondary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const plan = await smartApi(production, "shein-connect");
              const url = URL.createObjectURL(
                new Blob([JSON.stringify(plan)], { type: "application/json" }),
              );
              const a = document.createElement("a");
              a.href = url;
              a.download = "asoom-shein-connect.json";
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              setMessage(
                "نُزّلت قائمة المراجعة فقط. لم تُضف منتجات إلى السلة ولم تُسجل مشتريات.",
              );
            } catch (e) {
              setMessage((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          تنزيل قائمة SHEIN المؤهلة للمساعد
        </button>
      </details>
      {current ? (
        <>
          <p>
            الخطوة {index + 1} من {data!.rows.length} ·{" "}
            {data!.saved.visited[current.id]
              ? "تمت مراجعته سابقًا — ليس شراءً"
              : "بانتظار المراجعة"}
          </p>
          <ProductPhoto
            large
            name={current.group.name}
            src={
              order?.items?.[current.owner.itemIndex]?.imageUrl ||
              (!current.owner.itemIndex ? order?.image : undefined)
            }
          />
          <h3>{current.group.name}</h3>
          <div className="ops-facts">
            <p>المقاس: {current.group.size || "ناقص — راجعيه أولًا"}</p>
            <p>اللون: {current.group.color || "ناقص — راجعيه أولًا"}</p>
            <p>الكود: {current.group.sku || "غير مسجل"}</p>
            <p>العميلة: {current.owner.customerName}</p>
            <p>
              طلب #{current.owner.orderNumber} · المتبقي للشراء{" "}
              {current.owner.quantity - current.owner.purchased} قطعة
            </p>
          </div>
          <p>
            السعر المرجعي: {current.owner.referencePrice} — السعر الفعلي
            تراجعينه في حساب المورد.
          </p>
          <div className="ops-actions">
            {current.group.url ? (
              <a
                className="btn primary"
                href={current.group.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                فتح هذا المنتج في SHEIN / المورد
              </a>
            ) : (
              <p>الرابط ناقص؛ افتحي الطلب لإكماله دون تخمين منتج بديل.</p>
            )}
            <button
              className="btn secondary"
              onClick={() => onSelect(current.owner.orderId)}
            >
              حجز الكمية / تسجيل الشراء المؤكد
            </button>
          </div>
          <CopyShare
            text={`${current.group.name}\n${current.group.url}\nالمقاس ${current.group.size} — اللون ${current.group.color}\nالكمية ${current.owner.quantity - current.owner.purchased}`}
            label="نسخ بيانات المنتج الحالي"
          />
          <div className="ops-actions">
            <button
              className="btn secondary"
              disabled={busy || index === 0}
              onClick={() => void move(index - 1)}
            >
              السابق
            </button>
            <button
              className="btn primary"
              disabled={busy}
              onClick={() =>
                void move(Math.min(index + 1, data!.rows.length - 1), true)
              }
            >
              {index === data!.rows.length - 1
                ? "حفظ مراجعة آخر منتج"
                : "راجعت المنتج — حفظ والانتقال للتالي"}
            </button>
          </div>
          <p>
            {data!.saved.at &&
              `آخر حفظ ${new Date(data!.saved.at).toLocaleString("ar")}`}
          </p>
        </>
      ) : (
        data && (
          <p>
            لا توجد منتجات مؤهلة حاليًا. راجعي الاعتماد والتحصيل أو حدّثي القائمة
            بعد تغييرهما.
          </p>
        )
      )}
      <p role="status">{message}</p>
    </section>
  );
}
