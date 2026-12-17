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
      <h2>الشراء من شي إن</h2>
      <p>
        على الهاتف: من المدفوعة افتحي المنتج، واختاري المقاس واللون والكمية في
        شي إن. عودي لتحديد حالة السلة، ثم سجّلي رقم الطلب بعد الشراء.
      </p>
      <details className="desktop-helper">
        <summary>إعداد إضافة الكمبيوتر الاختيارية</summary>
        <p>
          فكّي ضغط الملف وحمّليه من صفحة إضافات Chrome في وضع المطوّر. اختاري الطلب
          ثم استخدمي رمز الربط خلال خمس دقائق.
        </p>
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
      </details>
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
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("eligible");
  const tabs = [
    ["list", "المدفوعة"],
    ["journey", "خطوة بخطوة"],
    ["orders", "تسجيل الشراء"],
    ["cost", "فاتورة المورد"],
  ];
  return (
    <section aria-label="مركز SHEIN والشراء">
      <nav className="ops-section-tabs bag-tabs" aria-label="أقسام مركز SHEIN">
        {tabs
          .filter(([id]) => props.profile.role === "admin" || id !== "journey")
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
      </nav>
      {tab === "list" && (
        <PurchaseCenter
          query={query}
          setQuery={setQuery}
          filter={filter}
          setFilter={setFilter}
          production={production}
          data={props.data}
          onSelect={(id) => {
            setSelected(id);
            setTab("orders");
            window.scrollTo(0, 0);
          }}
        />
      )}
      {tab === "journey" && (
        <PurchaseJourneyScreen
          orders={props.data.orders}
          production={production}
          onSelect={(id) => {
            setSelected(id);
            setTab("orders");
            window.scrollTo(0, 0);
          }}
        />
      )}
      {tab === "orders" && (
        <button className="back-link" onClick={() => setTab("list")}>
          رجوع إلى السلة
        </button>
      )}
      {tab === "orders" && (
        <OperationsWorkspace
          key={selected || "all"}
          {...props}
          port={port}
          onOpenBag={() => setTab("list")}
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
      {tab === "list" && (
        <details className="panel optional-tools">
          <summary>طريقة الشراء</summary>
          <PurchaseHelp />
        </details>
      )}
    </section>
  );
}
