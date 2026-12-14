"use client";
import { Package, Truck, ScanLine, ArrowLeft } from "lucide-react";
import type { AppData } from "@/lib/domain";
import type { WorkspacePage } from "@/lib/workspace-navigation";

export default function Workday({
  admin,
  data,
  navigate,
}: {
  admin: boolean;
  data: AppData;
  navigate: (page: WorkspacePage, task?: string) => void;
}) {
  const counts = { pending: 0, shipping: 0 };
  for (const { status } of data.orders)
    if (status === "pending" || status === "shipping") counts[status]++;
  return (
    <section className="panel workday" aria-label="واجهات التشغيل الجديدة">
      <header>
        <h2>مساحة العمل اليومية</h2>
        <button onClick={() => navigate("operations")}>
          فتح مركز العمليات <ArrowLeft size={16} />
        </button>
      </header>
      <div>
        <button onClick={() => navigate(admin ? "intake" : "catalog")}>
          <ScanLine />
          <span>
            {admin ? "استقبال الطلبات" : "مكتبة المنتجات"}
            <small>{admin ? "الروابط والوارد" : "بحث في المنتجات"}</small>
          </span>
        </button>
        <button onClick={() => navigate("orders", "pending")}>
          <Package />
          <span>
            قيد التجهيز<small>كل الفترات</small>
          </span>
          <b>{counts.pending}</b>
        </button>
        <button onClick={() => navigate("orders", "shipping")}>
          <Truck />
          <span>
            في الشحن<small>كل الفترات</small>
          </span>
          <b>{counts.shipping}</b>
        </button>
      </div>
    </section>
  );
}
