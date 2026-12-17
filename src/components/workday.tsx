"use client";
import {
  Package,
  Truck,
  ScanLine,
  ArrowLeft,
  Plus,
  ShoppingBag,
} from "lucide-react";
import type { AppData } from "@/lib/domain";
import type { WorkspacePage } from "@/lib/workspace-navigation";

/** Task-first landing. Counts are loaded orders, never invented today's sales. */
export default function Workday({
  admin,
  data,
  navigate,
  onNewOrder,
}: {
  admin: boolean;
  data: AppData;
  navigate: (page: WorkspacePage, task?: string) => void;
  onNewOrder?: () => void;
}) {
  const counts = { pending: 0, shipping: 0 };
  for (const { status } of data.orders)
    if (status === "pending" || status === "shipping") counts[status]++;
  return (
    <section
      className="workday daily-start"
      aria-label="واجهات التشغيل الجديدة"
    >
      <header className="daily-heading">
        <div>
          <span className="task-eyebrow">
            {admin ? "إدارة المتجر" : "مساحة الموظف"}
          </span>
          <h2>مساحة العمل اليومية</h2>
        </div>
        <button className="text-btn" onClick={() => navigate("operations")}>
          فتح مركز العمليات <ArrowLeft size={16} />
        </button>
      </header>
      {onNewOrder && (
        <button
          className="daily-hero"
          aria-label="بدء طلب جديد"
          onClick={onNewOrder}
        >
          <span className="daily-hero-icon">
            <ShoppingBag size={28} />
          </span>
          <span>
            <small>استقبال طلب</small>
            <strong>بدء طلب جديد</strong>
            <span>اختاري العميلة ثم أضيفي منتجاتها</span>
          </span>
          <Plus size={25} aria-hidden="true" />
        </button>
      )}
      <h3>طلبات تحتاج متابعتك</h3>
      <div className="daily-tasks">
        {admin && (
          <button onClick={() => navigate("intake")}>
            <span className="task-icon">
              <ScanLine />
            </span>
            <span>
              <strong>مراجعة المنتجات</strong>
              <small>روابط العميلات والصور الواردة</small>
            </span>
            <ArrowLeft size={17} />
          </button>
        )}
        <button onClick={() => navigate("orders", "pending")}>
          <span className="task-icon">
            <Package />
          </span>
          <span>
            <strong>قيد التجهيز</strong>
            <small>الطلبات المسجلة · كل الفترات</small>
          </span>
          <b className="task-count">{counts.pending}</b>
        </button>
        <button onClick={() => navigate("orders", "shipping")}>
          <span className="task-icon">
            <Truck />
          </span>
          <span>
            <strong>في الشحن</strong>
            <small>متابعة الطلب حتى التسليم</small>
          </span>
          <b className="task-count">{counts.shipping}</b>
        </button>
      </div>
      {!onNewOrder && (
        <p className="form-note">
          يمكنك متابعة الطلبات؛ إضافة طلب جديد تحتاج صلاحية الإضافة.
        </p>
      )}
      {admin && (
        <nav className="daily-links" aria-label="اختصارات الإدارة">
          {(
            [
              ["purchase", "مركز الشراء"],
              ["shipping", "الشحن والتسليم"],
              ["reports", "التقارير"],
            ] as const
          ).map(([id, title]) => (
            <button key={id} onClick={() => navigate(id)}>
              {title}
              <ArrowLeft size={15} />
            </button>
          ))}
        </nav>
      )}
    </section>
  );
}
