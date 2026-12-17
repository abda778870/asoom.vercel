"use client";
import { useState } from "react";
import type { ViewProps } from "./sales-app";
import IntegratedDesk from "./integrated-desk";
import {
  canManageWork,
  currencyLabel,
  money,
  paidFor,
  remaining,
  statusLabel,
} from "@/lib/domain";
export default function CustomerWorkspace({
  customerId,
  onBack,
  operationsEnabled,
  production,
  ...props
}: ViewProps & {
  customerId: string;
  onBack: () => void;
  operationsEnabled: boolean;
  production: boolean;
}) {
  const [tab, setTab] = useState("history");
  const customer = props.data.customers.find((c) => c.id === customerId);
  if (!customer)
    return (
      <p>
        لم تعد العميلة متاحة. <button onClick={onBack}>العودة للعملاء</button>
      </p>
    );
  const orders = props.data.orders.filter((o) => o.customerId === customerId);
  const payments = props.data.payments.filter((p) =>
    orders.some((o) => o.id === p.orderId),
  );
  const tabs = [
    ["history", "الطلبات والفواتير"],
    ["payments", "المدفوعات"],
    ["intake", "روابط الاستقبال"],
    ["finance", "المحفظة والتسويات"],
  ] as const;
  return (
    <section className="customer-workspace">
      <nav className="operation-breadcrumb" aria-label="مسار ملف العميلة">
        <button className="back-link" onClick={onBack}>
          رجوع إلى العميلات
        </button>
        <span>/</span>
        <strong>{customer.name}</strong>
      </nav>
      <header className="panel purchase-helper">
        <h2>{customer.name}</h2>
        <p>
          <b dir="ltr">{customer.phone}</b> ·{" "}
          {customer.city || "لم يحدد العنوان"}
        </p>
        <div className="ops-actions">
          {(canManageWork(props.profile) || props.profile.permissions.add) && (
            <button
              className="btn secondary"
              onClick={() => props.open({ type: "customer", id: customerId })}
            >
              تعديل بيانات العميلة
            </button>
          )}
          <button
            className="btn secondary"
            onClick={() => props.open({ type: "statement", id: customerId })}
          >
            كشف حساب وطباعته
          </button>
        </div>
      </header>
      <div
        className="ops-section-tabs"
        role="group"
        aria-label="أقسام ملف العميلة"
      >
        {tabs
          .filter(
            ([id]) =>
              props.profile.role === "admin" ||
              id === "history" ||
              id === "payments",
          )
          .map(([id, label]) => (
            <button
              key={id}
              className={tab === id ? "active" : ""}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
      </div>
      {tab === "history" && (
        <section className="operations-destinations" aria-label="طلبات العميلة">
          {orders.map((o) => (
            <article className="panel purchase-helper" key={o.id}>
              <h3>طلب #AS-{o.number}</h3>
              <p>
                {o.product} · {statusLabel[o.status]}
              </p>
              <p>
                الإجمالي {money(o.total)} {currencyLabel[o.currency]} · المدفوع{" "}
                {money(paidFor(o.id, payments))} · المتبقي{" "}
                {money(remaining(o, payments))}
              </p>
              <button
                className="btn secondary"
                onClick={() => props.open({ type: "invoice", order: o })}
              >
                عرض الفاتورة ومشاركتها
              </button>
            </article>
          ))}
          {!orders.length && <p>لم تُسجل طلبات بعد لهذه العميلة.</p>}
        </section>
      )}
      {tab === "payments" && (
        <section className="panel purchase-helper">
          <h3>المدفوعات المؤكدة فقط</h3>
          {payments.map((p) => (
            <article key={p.id}>
              <p>
                {money(p.amount)}{" "}
                {orders.find((o) => o.id === p.orderId)?.currency} ·{" "}
                {new Date(p.createdAt).toLocaleDateString("ar")} · طلب #AS-
                {orders.find((o) => o.id === p.orderId)?.number}
              </p>
            </article>
          ))}
          {!payments.length && (
            <p>لا مدفوعات مؤكدة مسجلة. رفع الإثبات لا ينشئ دفعة.</p>
          )}
        </section>
      )}
      {(tab === "intake" || tab === "finance") &&
        (operationsEnabled ? (
          <IntegratedDesk
            key={tab}
            data={props.data}
            profile={props.profile}
            reload={async () => {
              await props.onReload?.();
            }}
            view={tab}
            production={production}
            customerId={customerId}
          />
        ) : (
          <p>تحتاج هذه المساحة إلى تفعيل اتصال العمليات الآمن.</p>
        ))}
    </section>
  );
}
