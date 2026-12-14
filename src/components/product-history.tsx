"use client";
import { useMemo, useState } from "react";
import type { ViewProps } from "./sales-app";
import { normalizeOrderSearch } from "@/lib/order-query";
import { canManageWork, money } from "@/lib/domain";
/** Existing order history, not a second catalog database or an uncertain automatic merge. */
export default function ProductHistory({ data, open, profile }: ViewProps) {
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(0);
  const lines = useMemo(
    () =>
      data.orders
        .filter((o) => o.status !== "cancelled")
        .flatMap((order) =>
          (order.items || []).map((item, index) => ({
            order,
            item,
            key: order.id + ":" + index,
          })),
        )
        .filter(({ item }) =>
          normalizeOrderSearch(`${item.name} ${item.details}`).includes(
            normalizeOrderSearch(query),
          ),
        ),
    [data.orders, query],
  );
  return (
    <section className="panel product-history">
      <h2>مكتبة المنتجات المسجلة</h2>
      <p>
        بحث في تاريخ بنود الطلبات. التشابه لا يعني تطابق المقاس أو اللون؛ لا
        ندمج المنتجات تلقائيًا. أسعار الطلبات السابقة ليست سعر SHEIN الحالي.
      </p>
      <label>
        ابحثي بالاسم أو الكود أو المقاس
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(0);
          }}
          placeholder="اسم المنتج أو الكود"
        />
      </label>
      <p>{lines.length} بند مسجل</p>
      <div className="operations-destinations">
        {lines.slice(page * 24, page * 24 + 24).map(({ order, item, key }) => (
          <article className="intake-reference" key={key}>
            {item.imageUrl && (
              <img
                src={item.imageUrl}
                alt={item.name}
                loading="lazy"
                style={{ width: "100%", height: 150, objectFit: "contain" }}
              />
            )}
            <h3>{item.name}</h3>
            <p>{item.details}</p>
            <p>
              {item.quantity} قطعة ·{" "}
              {item.unitPrice === null ? "سعر غير محدد" : money(item.unitPrice)}{" "}
              {item.unitPrice !== null && order.currency}
            </p>
            <small>
              طلب #{order.number} ·{" "}
              {data.customers.find((c) => c.id === order.customerId)?.name}
            </small>
            <p>
              <button
                className="btn secondary"
                onClick={() => open({ type: "invoice", order })}
              >
                فتح الطلب والفاتورة
              </button>
              {(canManageWork(profile) || profile.permissions.add) && (
                <button
                  className="btn secondary"
                  onClick={() =>
                    open({
                      type: "order",
                      seedProduct: {
                        name: item.name,
                        details: item.details,
                        imagePath: item.image,
                        imageUrl: item.imageUrl,
                      },
                    })
                  }
                >
                  استخدام في طلب جديد بسعر جديد
                </button>
              )}
            </p>
          </article>
        ))}
      </div>
      {!lines.length && (
        <p>
          لا توجد نتائج مطابقة. أضيفي المنتجات عبر استقبال الطلبات أو إنشاء طلب.
        </p>
      )}
      <div className="ops-actions">
        <button
          className="btn secondary"
          disabled={!page}
          onClick={() => setPage(page - 1)}
        >
          السابق
        </button>
        <span>صفحة {page + 1}</span>
        <button
          className="btn secondary"
          disabled={(page + 1) * 24 >= lines.length}
          onClick={() => setPage(page + 1)}
        >
          التالي
        </button>
      </div>
    </section>
  );
}
