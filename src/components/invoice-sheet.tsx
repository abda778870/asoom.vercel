"use client";
import type { RefObject } from "react";
import type { DocumentRow, SalesDocument } from "@/lib/sales-document";
import { currencyLabel, money } from "@/lib/domain";
import { BRAND_MARK, BRAND_NAME } from "@/lib/brand";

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
export function BoutiqueHeader({ title }: { title?: string }) {
  return (
    <header className="boutique-header">
      <Sprig className="sprig-right" />
      <Sprig className="sprig-left" />
      <img
        className="boutique-mark"
        src={BRAND_MARK}
        alt=""
        width={60}
        height={60}
      />
      <p className="boutique-wordmark" dir="ltr">
        {BRAND_NAME}
      </p>
      <div className="boutique-divider" aria-hidden="true">
        <span>❧</span>
      </div>
      {title && <h2>{title}</h2>}
    </header>
  );
}
export default function InvoiceSheet({
  document: doc,
  rows,
  page,
  pageCount,
  target,
}: {
  document: SalesDocument;
  rows: DocumentRow[];
  page: number;
  pageCount: number;
  target?: RefObject<HTMLDivElement | null>;
}) {
  const statement = doc.kind === "statement";
  const currency = currencyLabel[doc.currency];
  const issuedDate = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Aden",
  }).format(new Date(doc.issuedAt));
  const amount = (value: number | undefined) =>
    value === undefined ? (
      "—"
    ) : (
      <>
        {money(value)} <small>{currency}</small>
      </>
    );
  return (
    <div
      className={`invoice-sheet boutique-invoice document-paper ${statement ? "statement-paper" : ""}`}
      ref={target}
      dir="rtl"
      aria-label={`${doc.title} ${doc.reference}، صفحة ${page} من ${pageCount}`}
    >
      <BoutiqueHeader title={statement ? doc.title : undefined} />
      <div className="boutique-customer-row">
        <div className="boutique-customer">
          <p>
            <span>العميل</span>
            <strong>{doc.customer.name}</strong>
          </p>
          <p>
            <span>الهاتف</span>
            <bdi>{doc.customer.phone}</bdi>
          </p>
          {doc.customer.city && (
            <p>
              <span>المدينة</span>
              <span>{doc.customer.city}</span>
            </p>
          )}
        </div>
        <dl className="boutique-reference">
          <div>
            <dt>{statement ? "رقم الكشف" : "رقم الفاتورة"}</dt>
            <dd dir="ltr">{doc.reference}</dd>
          </div>
          <div>
            <dt>التاريخ</dt>
            <dd>
              <time dateTime={doc.issuedAt}>{issuedDate}</time>
            </dd>
          </div>
          <div>
            <dt>العملة</dt>
            <dd>
              {currency} <bdi>({doc.currency})</bdi>
            </dd>
          </div>
        </dl>
      </div>
      <div className="boutique-order-note">{doc.note}</div>
      {doc.legacyImage && page === 1 && (
        <div className="boutique-legacy">
          <img
            src={doc.legacyImage}
            alt="صورة الطلب السابقة"
            crossOrigin="anonymous"
          />
          <span>صورة الطلب</span>
        </div>
      )}
      <div
        className={`boutique-products ${statement ? "statement-columns" : doc.perItem ? "with-prices" : "manual-prices"}`}
        role="table"
        aria-label={statement ? "طلبات الكشف" : "منتجات الفاتورة"}
      >
        <div className="boutique-columns" role="row">
          {statement && <span role="columnheader">رقم الطلب</span>}
          <span role="columnheader">{statement ? "الوصف" : "المنتج"}</span>
          {!statement && <span role="columnheader">الكمية</span>}
          {(statement || doc.perItem) && (
            <>
              <span role="columnheader">
                {statement ? "الإجمالي" : "سعر الوحدة"}
              </span>
              <span role="columnheader">
                {statement ? "المدفوع" : "المبلغ"}
              </span>
            </>
          )}
          {statement && <span role="columnheader">المتبقي</span>}
        </div>
        {rows.map((row) => (
          <div
            className="invoice-line boutique-product-row"
            key={row.key}
            role="row"
          >
            {statement && (
              <div className="statement-reference" role="cell">
                <bdi>{row.reference}</bdi>
              </div>
            )}
            <div className="boutique-product-info" role="cell">
              {row.imageUrl ? (
                <img
                  className="invoice-item-image"
                  src={row.imageUrl}
                  alt={`صورة ${row.name}`}
                  crossOrigin="anonymous"
                />
              ) : (
                !statement && (
                  <span className="boutique-item-number">
                    {row.index || "•"}
                  </span>
                )
              )}
              <div>
                <b>
                  {row.name}
                  {row.continuation && <small> — تابع</small>}
                </b>
                {row.details && <p>{row.details}</p>}
              </div>
            </div>
            {!statement && (
              <div className="boutique-quantity" role="cell">
                <span className="boutique-mobile-label">الكمية: </span>
                {row.quantity ?? "—"}
              </div>
            )}
            {(statement || doc.perItem) && (
              <>
                <div className="boutique-unit-price" role="cell">
                  <span className="boutique-mobile-label">
                    {statement ? "الإجمالي: " : "سعر الوحدة: "}
                  </span>
                  {amount(
                    statement ? row.amount : (row.unitPrice ?? undefined),
                  )}
                </div>
                <div className="boutique-line-total" role="cell">
                  <span className="boutique-mobile-label">
                    {statement ? "المدفوع: " : "المبلغ: "}
                  </span>
                  {amount(statement ? row.paid : row.amount)}
                </div>
              </>
            )}
            {statement && (
              <div className="statement-due" role="cell">
                <span className="boutique-mobile-label">المتبقي: </span>
                {amount(row.due)}
              </div>
            )}
          </div>
        ))}
      </div>
      {!statement && !doc.perItem && (
        <p className="boutique-pricing-note">
          التسعير بإجمالي الطلب؛ لا توجد أسعار منفصلة للمنتجات.
        </p>
      )}
      <div className="invoice-totals boutique-totals">
        <p className="boutique-totals-caption">
          {statement ? "ملخص الكشف بالكامل" : "ملخص الطلب بالكامل"}
          {pageCount > 1 && " — وليس مجموع هذه الصفحة فقط"}
        </p>
        <div>
          <span>الإجمالي</span>
          <strong>{amount(doc.total)}</strong>
        </div>
        <div>
          <span>المدفوع</span>
          <strong>{amount(doc.paid)}</strong>
        </div>
        <div className="invoice-due">
          <span>المتبقي</span>
          <strong>{amount(doc.due)}</strong>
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
