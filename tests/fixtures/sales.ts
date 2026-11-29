// Test-only fixtures. Never import this module from application code.
import { AppData, Customer, Order, Payment } from "../../src/lib/domain";
export function createSalesFixture(): AppData {
  const daysAgo = (n: number, h = 10) => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    d.setHours(h, 24, 0, 0);
    return d.toISOString();
  };
  const customers: Customer[] = [
    {
      id: "c1",
      name: "سارة أحمد",
      phone: "967777123451",
      city: "عدن · المنصورة",
      tag: "trusted",
    },
    {
      id: "c2",
      name: "نورة محمد",
      phone: "967777123452",
      city: "عدن · كريتر",
      tag: "deposit",
    },
    {
      id: "c3",
      name: "ريم عبدالله",
      phone: "967777123453",
      city: "عدن · خور مكسر",
      tag: "trusted",
    },
    {
      id: "c4",
      name: "أحمد علي",
      phone: "967777123454",
      city: "عدن · الشيخ عثمان",
      tag: "prepaid",
    },
    {
      id: "c5",
      name: "مريم خالد",
      phone: "967777123455",
      city: "عدن · المعلا",
      tag: "trusted",
    },
    {
      id: "c6",
      name: "هند صالح",
      phone: "967777123456",
      city: "لحج",
      tag: "deposit",
    },
    {
      id: "c7",
      name: "عبدالرحمن عمر",
      phone: "967777123457",
      city: "عدن · المنصورة",
      tag: "trusted",
    },
    {
      id: "c8",
      name: "لينا سعيد",
      phone: "967777123458",
      city: "عدن · التواهي",
      tag: "prepaid",
    },
  ];
  const products = [
    "فستان صيفي أنيق",
    "iPhone 15 Pro Max",
    "طقم نسائي قطعتين",
    "Samsung S24 Ultra",
    "حقيبة كتف نسائية",
    "عباية كريب فاخرة",
    "iPhone 15",
    "بلوزة قطنية",
    "طقم إكسسوارات",
    "فستان سهرة",
    "حذاء رياضي",
    "Xiaomi Redmi Note 13",
    "فستان ساتان",
    "حقيبة جلد",
    "جاكيت نسائي",
    "iPhone 14 Pro",
  ];
  const amounts = [
    285, 4500, 190, 3800, 145, 320, 3200, 95, 120, 450, 280, 850, 240, 175, 390,
    2600,
  ];
  const orders: Order[] = products.map((product, i) => ({
    id: `o${i + 1}`,
    number: 1048 - i,
    customerId: customers[i % 8].id,
    departmentId: [1, 3, 6, 11, 15].includes(i) ? "phone" : "shein",
    product,
    details: [1, 3, 6, 11, 15].includes(i)
      ? "256 GB · تيتانيوم طبيعي · ضمان سنة"
      : "المقاس: M · اللون: حسب الصورة",
    batch: [1, 3, 6, 11, 15].includes(i) ? "" : "SH-024",
    quantity: i === 2 ? 2 : 1,
    total: i === 8 ? 18000 : i === 11 ? 240 : amounts[i],
    cost: i === 8 ? 12000 : i === 11 ? 200 : Math.round(amounts[i] * 0.74),
    currency: i === 8 ? "YER" : i === 11 ? "USD" : "SAR",
    status:
      i === 0
        ? "pending"
        : i % 4 === 1
          ? "shipping"
          : i % 4 === 2
            ? "completed"
            : i % 4 === 3
              ? "pending"
              : "completed",
    paymentMethod: i % 3 === 0 ? "deposit" : i % 3 === 1 ? "delivery" : "full",
    createdAt: daysAgo(i < 5 ? 0 : i - 4, 13 - (i % 6)),
    createdBy: i % 3 === 0 ? "نور" : "أسوم",
  }));
  const payments: Payment[] = orders.flatMap((o, i) =>
    i % 3 === 1
      ? []
      : [
          {
            id: `p${i}`,
            orderId: o.id,
            amount: i % 3 === 0 ? Math.round(o.total / 2) : o.total,
            createdAt: o.createdAt,
            createdBy: o.createdBy,
          },
        ],
  );
  return {
    customers,
    orders,
    payments,
    departments: [
      { id: "shein", name: "شي إن", kind: "fashion" },
      { id: "phone", name: "وكالة الجوالات", kind: "phone" },
    ],
    expenses: [
      {
        id: "e1",
        title: "توصيل وتغليف",
        amount: 85,
        currency: "SAR",
        createdAt: daysAgo(0),
        createdBy: "أسوم",
      },
    ],
    activities: [
      {
        id: "a1",
        text: "أضافت طلباً جديداً #AS-1048 لسارة أحمد",
        user: "نور",
        kind: "order",
        createdAt: daysAgo(0, 13),
      },
      {
        id: "a2",
        text: "سجّلت دفعة بقيمة 190 ر.س للطلب #AS-1046",
        user: "أسوم",
        kind: "payment",
        createdAt: daysAgo(0, 12),
      },
      {
        id: "a3",
        text: "حدّثت حالة الطلب #AS-1047 إلى في الشحن",
        user: "أسوم",
        kind: "system",
        createdAt: daysAgo(0, 11),
      },
    ],
    profiles: [
      {
        id: "demo-admin",
        name: "أسوم",
        username: "asoom",
        role: "admin",
        active: true,
        permissions: { add: true, payment: true, delete: true, profit: true },
      },
      {
        id: "demo-staff",
        name: "نور",
        username: "nour",
        role: "staff",
        active: true,
        permissions: { add: true, payment: true, delete: false, profit: false },
      },
    ],
  };
}
