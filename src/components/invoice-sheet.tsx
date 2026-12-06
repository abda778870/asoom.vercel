"use client";
import type { RefObject } from "react";
import type { Customer, Order } from "@/lib/domain";
import { currencyLabel, money, statusLabel } from "@/lib/domain";
import { BRAND_MARK, BRAND_NAME } from "@/lib/brand";
import type { OrderItem } from "@/lib/order-items";
import { INVOICE_ITEMS_PER_PAGE } from "@/lib/invoice-layout";

function Sprig({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`invoice-sprig ${className}`}
      viewBox="0 0 100 120"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M12 110C36 90 47 57 86 10"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <g fill="currentColor">
        <path d="M28 94C9 88 8 70 9 61C25 67 32 80 28 94Z" />
        <path d="M28 94C47 96 58 84 62 74C44 74 33 82 28 94Z" />
        <path d="M44 70C26 62 27 46 30 37C45 45 49 57 44 70Z" />
        <path d="M44 70C64 74 76 59 80 50C62 50 49 57 44 70Z" />
        <path d="M62 45C47 36 51 20 55 13C67 23 68 35 62 45Z" />
        <path d="M62 45C81 46 93 34 96 24C81 24 68 32 62 45Z" />
        <path d="M80 19C73 7 83 1 93 0C94 10 87 18 80 19Z" />
      </g>
    </svg>
  );
}
export default function InvoiceSheet({
  order,
  customer,
  paid,
  due,
  items,
  page,
  pageCount,
  target,
}: {
  order: Order;
  customer: Customer;
  paid: number;
  due: number;
  items: OrderItem[];
  page: number;
  pageCount: number;
  target: RefObject<HTMLDivElement | null>;
}) {
  const perItem = order.pricingMode === "per_item";
  const currency = currencyLabel[order.currency];
  const issuedDate = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Aden",
  }).format(new Date(order.createdAt));
  return (
    <div
      className="invoice-sheet boutique-invoice"
      ref={target}
      dir="rtl"
      aria-label={`فاتورة AS-${order.number}، صفحة ${page} من ${pageCount}`}
    >
      <header className="boutique-header">
        <Sprig className="sprig-right" />
        <Sprig className="sprig-left" />
        <img
          className="boutique-mark"
          src={BRAND_MARK}
          alt=""
          width={74}
          height={74}
        />
        <p className="boutique-wordmark" dir="ltr">
          {BRAND_NAME}
        </p>
        <div className="boutique-divider" aria-hidden="true">
          <span>❧</span>
        </div>
        <h2>فاتورة</h2>
      </header>
      <div className="boutique-customer-row">
        <div className="boutique-customer">
          <p>
            <span>العميل</span>
            <strong>{customer.name}</strong>
          </p>
          <p>
            <span>الهاتف</span>
            <bdi>{customer.phone}</bdi>
          </p>
          {customer.city && (
            <p>
              <span>المدينة</span>
              <span>{customer.city}</span>
            </p>
          )}
        </div>
        <dl className="boutique-reference">
          <div>
            <dt>رقم الفاتورة</dt>
            <dd dir="ltr">AS-{order.number}</dd>
          </div>
          <div>
            <dt>التاريخ</dt>
            <dd>
              <time dateTime={order.createdAt}>{issuedDate}</time>
            </dd>
          </div>
        </dl>
      </div>
      <div className="boutique-order-note">
        <span>{statusLabel[order.status]}</span>
        <span>عدد القطع: {order.quantity}</span>
        {order.batch && <span>الدفعة: {order.batch}</span>}
      </div>
      {order.items?.length && order.details ? (
        <p className="boutique-note">ملاحظات الطلب: {order.details}</p>
      ) : null}
      {order.image && (
        <div className="boutique-legacy">
          <img
            src={order.image}
            alt="صورة الطلب السابقة"
            crossOrigin="anonymous"
          />
          <span>صورة الطلب</span>
        </div>
      )}
      <div
        className={`boutique-products ${perItem ? "with-prices" : "manual-prices"}`}
        role="table"
        aria-label="منتجات الفاتورة"
      >
        <div className="boutique-columns" role="row">
          <span role="columnheader">المنتج</span>
          <span role="columnheader">الكمية</span>
          {perItem && (
            <>
              <span role="columnheader">سعر الوحدة</span>
              <span role="columnheader">المبلغ</span>
            </>
          )}
        </div>
        {items.map((item, index) => (
          <div
            className="invoice-line boutique-product-row"
            key={(page - 1) * INVOICE_ITEMS_PER_PAGE + index}
            role="row"
          >
            <div className="boutique-product-info" role="cell">
              {item.imageUrl ? (
                <img
                  className="invoice-item-image"
                  src={item.imageUrl}
                  alt={`صورة ${item.name}`}
                  crossOrigin="anonymous"
                />
              ) : (
                <span
                  className="boutique-item-number"
                  aria-label={`المنتج ${(page - 1) * INVOICE_ITEMS_PER_PAGE + index + 1}`}
                >
                  {(page - 1) * INVOICE_ITEMS_PER_PAGE + index + 1}
                </span>
              )}
              <div>
                <b>{item.name}</b>
                {item.details && <p>{item.details}</p>}
              </div>
            </div>
            <div className="boutique-quantity" role="cell">
              <span className="boutique-mobile-label">الكمية: </span>
              {item.quantity}
            </div>
            {perItem && (
              <>
                <div className="boutique-unit-price" role="cell">
                  <span className="boutique-mobile-label">سعر الوحدة: </span>
                  {item.unitPrice === null ? (
                    "—"
                  ) : (
                    <>
                      {money(item.unitPrice)} <small>{currency}</small>
                    </>
                  )}
                </div>
                <div className="boutique-line-total" role="cell">
                  <span className="boutique-mobile-label">المبلغ: </span>
                  {item.unitPrice === null ? (
                    "—"
                  ) : (
                    <>
                      {money(
                        (Math.round(item.unitPrice * 100) * item.quantity) /
                          100,
                      )}{" "}
                      <small>{currency}</small>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        ))}
      </div>
      {!perItem && (
        <p className="boutique-pricing-note">
          التسعير بإجمالي الطلب؛ لا توجد أسعار منفصلة للمنتجات.
        </p>
      )}
      <div className="invoice-totals boutique-totals">
        {pageCount > 1 && (
          <p className="boutique-totals-caption">
            ملخص الطلب بالكامل — وليس مجموع هذه الصفحة فقط
          </p>
        )}
        <div>
          <span>الإجمالي</span>
          <strong>
            {money(order.total)} <small>{currency}</small>
          </strong>
        </div>
        <div>
          <span>المدفوع</span>
          <strong>
            {money(paid)} <small>{currency}</small>
          </strong>
        </div>
        <div className="invoice-due">
          <span>المتبقي</span>
          <strong>
            {money(due)} <small>{currency}</small>
          </strong>
        </div>
      </div>
      <footer className="boutique-footer">
        <Sprig />
        <div>
          <p>شكراً لثقتكم</p>
          <small>
            صفحة {page} من {pageCount}
          </small>
        </div>
        <Sprig className="sprig-left" />
      </footer>
    </div>
  );
}
