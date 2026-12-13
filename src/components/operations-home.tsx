"use client";
import {
  ArrowLeft,
  ShoppingBag,
  ScanLine,
  ReceiptText,
  Wallet,
  Package,
  Truck,
  RotateCcw,
  Sparkles,
  LibraryBig,
} from "lucide-react";
import type { WorkspacePage } from "@/lib/workspace-navigation";
const destinations = [
  {
    id: "intake",
    title: "استقبال الطلبات والروابط",
    text: "روابط العميلات الخاصة، الصور، مراجعة البنود وتسعيرها.",
    icon: ScanLine,
  },
  {
    id: "catalog",
    title: "مكتبة المنتجات",
    text: "البحث في المنتجات المسجلة والرجوع إلى صورها وطلباتها.",
    icon: LibraryBig,
  },
  {
    id: "pricing",
    title: "التسعير",
    text: "سياسة السعر والخصومات والصرف؛ اعتماد يدوي قبل الفاتورة.",
    icon: ShoppingBag,
  },
  {
    id: "invoices",
    title: "الفواتير",
    text: "مراجعة المستندات والنسخ المعتمدة والطباعة والمشاركة.",
    icon: ReceiptText,
  },
  {
    id: "wallets",
    title: "المحافظ والتسويات",
    text: "أرصدة العميلات والتسويات؛ الإثبات لا يعني تحصيلاً مؤكدًا.",
    icon: Wallet,
  },
  {
    id: "purchase",
    title: "مركز الشراء",
    text: "الشراء المراجع وتكلفة المورد ومساعد Chrome الاختياري.",
    icon: Package,
  },
  {
    id: "shipping",
    title: "الشحن والتسليم",
    text: "متابعة الطرود والكميات والتسليم الجزئي.",
    icon: Truck,
  },
  {
    id: "returns",
    title: "المرتجعات",
    text: "متابعة المرتجع وفصل استرداد المورد عن حق العميلة.",
    icon: RotateCcw,
  },
  {
    id: "advisor",
    title: "المستشار التجاري",
    text: "قراءة بيانات النشاط والتوصيات؛ دون تنفيذ مالي تلقائي.",
    icon: Sparkles,
  },
] as const;
export default function OperationsHome({
  navigate,
}: {
  navigate: (page: WorkspacePage) => void;
}) {
  return (
    <section aria-label="مركز العمليات" className="operations-home">
      <header>
        <h2>ما المهمة التالية؟</h2>
        <p>
          اختاري مساحة واحدة. كل مساحة تستخدم محركات العمل الحالية دون تكرار
          الحسابات.
        </p>
      </header>
      <div className="operations-destinations">
        {destinations.map((d) => (
          <button
            className="panel operation-destination"
            key={d.id}
            onClick={() => navigate(d.id)}
          >
            <d.icon size={26} />
            <strong>{d.title}</strong>
            <span>{d.text}</span>
            <ArrowLeft size={17} />
          </button>
        ))}
      </div>
    </section>
  );
}
