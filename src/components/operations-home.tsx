"use client";
import { visibleDestination } from "@/lib/workspace-navigation";
import { type Profile } from "@/lib/domain";
import { usePageFilter } from "./use-page-filter";
import { normalizeOrderSearch } from "@/lib/order-query";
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
  Layers3,
  Banknote,
  ChartColumn,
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
  {
    id: "batches",
    title: "التجميع والشحنات",
    text: "جمع الطلبات في دفعات ومتابعة الشحنات.",
    icon: Layers3,
  },
  {
    id: "payments",
    title: "المدفوعات والمصاريف",
    text: "تسجيل الحركة المالية ومراجعة سجل الدفع.",
    icon: Banknote,
  },
  {
    id: "reports",
    title: "التقارير",
    text: "مراجعة المبيعات ونتائج النشاط.",
    icon: ChartColumn,
  },
] as const;
const groups = [
  ["استقبال الطلب", ["intake", "catalog", "pricing"]],
  ["الفوترة والتحصيل", ["invoices", "payments", "wallets"]],
  ["الشراء والتوصيل", ["purchase", "batches", "shipping", "returns"]],
  ["متابعة النشاط", ["advisor", "reports"]],
] as const;
export default function OperationsHome({
  navigate,
  profile,
}: {
  navigate: (page: WorkspacePage) => void;
  profile?: Profile;
}) {
  const [query, setQuery] = usePageFilter(profile?.id, "task-query", "");
  const [group, setGroup] = usePageFilter(profile?.id, "task-group", "");
  const words = normalizeOrderSearch(query).split(" ");
  const sections = groups
    .map(([title, ids], index) => ({
      title,
      index,
      items: ids
        .map((id) => destinations.find((d) => d.id === id)!)
        .filter((d) => !profile || visibleDestination(profile, d.id))
        .filter((d) =>
          words.every((w) =>
            normalizeOrderSearch([title, d.title, d.text].join(" ")).includes(
              w,
            ),
          ),
        ),
    }))
    .filter((g) => g.items.length && (!group || g.title === group));
  return (
    <section aria-label="مركز العمليات" className="operations-home">
      <header>
        <h2>ما المهمة التالية؟</h2>
        <input
          type="search"
          value={query}
          aria-label="البحث عن مهمة"
          placeholder="ابحثي عن مهمة، مثل الشحن أو الفواتير"
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>
      <nav className="task-switch" aria-label="تصفية مهام المتجر">
        {[
          "",
          ...groups
            .filter(
              ([, ids]) =>
                !profile || ids.some((id) => visibleDestination(profile, id)),
            )
            .map(([title]) => title),
        ].map((title) => (
          <button
            key={title}
            aria-pressed={group === title}
            onClick={() => setGroup(title)}
          >
            {title || "الكل"}
          </button>
        ))}
      </nav>
      {(query || group || !sections.length) && (
        <div className="button-row">
          <span role="status">
            {!sections.length ? "لم نجد هذه المهمة." : "المهام المطابقة فقط"}
          </span>
          <button
            className="btn secondary"
            onClick={() => {
              setQuery("");
              setGroup("");
            }}
          >
            عرض كل المهام
          </button>
        </div>
      )}
      {profile && (
        <div className="more-shortcuts" aria-label="الأدوات والإعدادات">
          <button
            className="btn secondary"
            onClick={() => navigate("settings")}
          >
            إعدادات الحساب{profile.role === "admin" ? " والمتجر" : ""}
          </button>
          <button
            className="btn secondary"
            onClick={() => navigate("activity")}
          >
            سجل النشاط
          </button>
          {profile.role === "admin" && (
            <button className="btn secondary" onClick={() => navigate("trash")}>
              المحذوفات والاسترجاع
            </button>
          )}
        </div>
      )}
      {sections.map(({ title, items, index: i }) => (
        <section key={title} className="journey-group">
          <h3>
            <span>0{i + 1}</span>
            {title}
          </h3>
          <div className="operations-destinations">
            {items.map((d) => (
              <button
                className="panel operation-destination"
                key={d.id}
                data-destination={d.id}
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
      ))}
    </section>
  );
}
