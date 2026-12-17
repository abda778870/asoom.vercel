"use client";
import ProductPhoto from "./product-photo";
import { useRef, useState } from "react";
import { ArrowRight, FileText, Pencil, Wallet } from "lucide-react";
import type { ViewProps } from "./sales-app";
import { OrdersView } from "./views";
import { Badge, Empty } from "./ui";
import {
  customerDetails,
  canManageWork,
  currencyLabel,
  money,
  paidFor,
  remaining,
} from "@/lib/domain";

/** Same filtered records and original mutations; selection never changes an order. */
export default function OrderDesk(
  props: ViewProps & { initialStatus?: string | null },
) {
  const [selected, setSelected] = useState<string | null>(null);
  const detail = useRef<HTMLElement>(null);
  const order = props.data.orders.find((o) => o.id === selected);
  const customer = props.data.customers.find((c) => c.id === order?.customerId);
  const canEdit = canManageWork(props.profile) || props.profile.permissions.add;
  const canPay =
    canManageWork(props.profile) || props.profile.permissions.payment;
  return (
    <div className={`order-desk ${selected ? "has-selection" : ""}`}>
      <div className="order-desk-list">
        <OrdersView
          {...props}
          cards
          selectedOrderId={selected}
          open={(modal) => {
            if (modal.type !== "invoice" || !modal.order) {
              props.open(modal);
              return;
            }
            setSelected(modal.order.id);
            requestAnimationFrame(() => {
              detail.current?.focus({ preventScroll: true });
              if (innerWidth < 1101)
                detail.current?.scrollIntoView({ block: "start" });
            });
          }}
        />
      </div>
      <section
        className="panel order-desk-detail"
        aria-label="ملف الطلب المحدد"
        ref={detail}
        tabIndex={-1}
      >
        {!order ? (
          <Empty
            title={selected ? "الطلب لم يعد متاحًا" : "اختاري طلبًا"}
            text="تفاصيل الطلب وخطوته التالية هنا، مع الاحتفاظ بموضع القائمة والبحث."
          />
        ) : (
          <>
            <button
              className="btn secondary order-desk-back"
              onClick={() => {
                setSelected(null);
                requestAnimationFrame(() =>
                  document
                    .querySelector<HTMLElement>(`[data-order-id="${order.id}"]`)
                    ?.focus(),
                );
              }}
            >
              <ArrowRight size={17} />
              العودة للطلبات
            </button>
            <header>
              <span className="task-eyebrow">تفاصيل الطلب</span>
              <div className="order-desk-title">
                <h2>
                  <bdi>AS-{order.number}</bdi>
                </h2>
                <Badge status={order.status} />
              </div>
              <h3>{customer?.name || "عميلة غير متاحة"}</h3>
            </header>
            <div className="order-desk-products">
              {(order.items?.length
                ? order.items
                : [
                    {
                      name: order.product,
                      details: order.details,
                      quantity: order.quantity,
                      unitPrice: null,
                      imageUrl: order.image,
                    },
                  ]
              ).map((item, i) => (
                <article key={i}>
                  <ProductPhoto src={item.imageUrl} name={item.name} large />
                  <div>
                    <strong>{item.name}</strong>
                    <p>
                      {customerDetails(item.details) || "دون تفاصيل إضافية"}
                    </p>
                    {customerDetails(item.details) !== item.details && (
                      <details>
                        <summary>تفاصيل المصدر</summary>
                        <p>{item.details}</p>
                      </details>
                    )}
                    <small>الكمية: {item.quantity}</small>
                  </div>
                </article>
              ))}
            </div>
            <dl className="order-desk-totals">
              <div>
                <dt>الإجمالي</dt>
                <dd>
                  {money(order.total)} {currencyLabel[order.currency]}
                </dd>
              </div>
              <div>
                <dt>المدفوع المؤكد</dt>
                <dd>
                  {money(paidFor(order.id, props.data.payments))}{" "}
                  {currencyLabel[order.currency]}
                </dd>
              </div>
              <div>
                <dt>المتبقي</dt>
                <dd>
                  {money(remaining(order, props.data.payments))}{" "}
                  {currencyLabel[order.currency]}
                </dd>
              </div>
            </dl>
            <p className="form-note">
              راجعي المنتجات والمقاسات قبل الاعتماد. عرض الملف لا يسجل شراءً أو
              دفعة.
            </p>
            <div className="order-desk-actions">
              {canEdit && (
                <button
                  className="btn primary"
                  onClick={() => props.open({ type: "order", order })}
                >
                  <Pencil size={17} />
                  تعديل المنتجات والمقاسات
                </button>
              )}
              <button
                className="btn secondary"
                onClick={() => props.open({ type: "invoice", order })}
              >
                <FileText size={17} />
                فتح الفاتورة ومشاركتها
              </button>
              {canPay &&
                order.status !== "cancelled" &&
                remaining(order, props.data.payments) > 0 && (
                  <button
                    className="btn secondary"
                    onClick={() => props.open({ type: "payment", order })}
                  >
                    <Wallet size={17} />
                    تسجيل دفعة
                  </button>
                )}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
