"use client";
import { useState } from "react";
import type { ViewProps } from "./sales-app";
import type { OperationsPort } from "@/lib/operations-ui";
import PurchaseCenter from "./purchase-center";
import OperationsWorkspace from "./operations-workspace";
import IntegratedDesk from "./integrated-desk";
import SupplierBatch from "./supplier-batch";
import PurchaseJourneyScreen from "./purchase-journey";
import CopyShare from "./copy-share";
export function PurchaseHelp() {
  return (
    <section className="panel purchase-helper">
      <h2>مساعد SHEIN الاختياري</h2>
      <p>
        لا يوجد اتصال رسمي بسلة SHEIN ولا شراء آلي. افتحي روابط المنتجات، راجعي
        منطقة الحساب والسعر والمقاس واللون، ثم سجلي الشراء المؤكد ورقم المورد من
        تبويب الحجوزات.
      </p>
      <ol>
        <li>
          على الهاتف: استخدمي رابط المنتج وتطبيق SHEIN ثم احفظي تقدمك في ASOOM.
        </li>
        <li>
          على الكمبيوتر: نزلي المساعد وفكّي ZIP، ثم من chrome://extensions فعّلي
          وضع المطور واختاري تحميل إضافة غير مضغوطة.
        </li>
        <li>
          اختاري طلبًا، وأنشئي رمز إقران خمس دقائق، وانسخيه إلى المساعد مع عنوان
          موقعك.
        </li>
        <li>
          راجعي الحقول وأرسليها للقائمة الداخلية فقط. يبقى تأكيد الشراء والدفع
          للإدارة.
        </li>
      </ol>
      <div className="desktop-helper">
        <a
          className="btn secondary"
          href="/downloads/asoom-purchase-extension.zip"
          download
        >
          تنزيل إضافة Chrome
        </a>
      </div>
      <CopyShare
        text={
          typeof location === "undefined"
            ? "https://asoom-vercel.vercel.app"
            : location.origin
        }
        label="نسخ عنوان نظام ASOOM للمساعد"
      />
      <p>
        لا تطلب الإضافة كلمة مرور أو ملفات ارتباط أو صلاحيات صفحة المورد. رمز
        الإقران حساس، مؤقت ومقيّد بطلب واحد؛ لا تشاركيه مع العميلة.
      </p>
    </section>
  );
}
export default function PurchaseWorkspace({
  port,
  production,
  initialOrderId,
  ...props
}: ViewProps & {
  port?: OperationsPort;
  production: boolean;
  initialOrderId?: string;
}) {
  const [tab, setTab] = useState(initialOrderId ? "orders" : "list"),
    [selected, setSelected] = useState(initialOrderId);
  const tabs = [
    ["list", "المؤهل للشراء"],
    ["journey", "الشراء خطوة بخطوة"],
    ["orders", "الحجوزات وتقدم الشراء"],
    ["cost", "فاتورة المورد والتكلفة"],
    ["helper", "مساعد SHEIN وChrome"],
  ];
  return (
    <section aria-label="مركز SHEIN والشراء">
      <nav className="ops-section-tabs" aria-label="أقسام مركز SHEIN">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            aria-pressed={tab === id}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "list" && (
        <PurchaseCenter
          production={production}
          data={props.data}
          onSelect={(id) => {
            setSelected(id);
            setTab("orders");
          }}
        />
      )}
      {tab === "journey" && (
        <PurchaseJourneyScreen
          production={production}
          onSelect={(id) => {
            setSelected(id);
            setTab("orders");
          }}
        />
      )}
      {tab === "orders" && (
        <OperationsWorkspace
          key={selected || "all"}
          {...props}
          port={port}
          initialSection="purchase"
          initialOrderId={selected}
        />
      )}
      {tab === "cost" && (
        <>
          <SupplierBatch
            production={production}
            reload={props.onReload || (async () => {})}
          />
          <details className="panel purchase-helper">
            <summary>مطابقة فاتورة لطلب واحد وسجل التكاليف</summary>
            <IntegratedDesk
              data={props.data}
              profile={props.profile}
              production={production}
              reload={props.onReload || (async () => {})}
              view="finance"
              focus="supplier."
              initialOrderId={selected}
            />
          </details>
        </>
      )}
      {tab === "helper" && <PurchaseHelp />}
    </section>
  );
}
