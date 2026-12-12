import type { OrderItem, PricingMode } from "./order-items";
import { BRAND_NAME } from "./brand";
export type Currency = "SAR" | "YER" | "USD";
export type Status = "pending" | "shipping" | "completed" | "cancelled";
export type Page =
  | "dashboard"
  | "orders"
  | "customers"
  | "payments"
  | "batches"
  | "reports"
  | "activity"
  | "settings"
  | "trash";
export type Permissions = {
  workAdmin?: boolean;
  add: boolean;
  payment: boolean;
  delete: boolean;
  profit: boolean;
};
export interface Profile {
  id: string;
  name: string;
  username: string;
  role: "admin" | "staff";
  permissions: Permissions;
  active: boolean;
}
/** Full business access does not include team, backups or integrations. */
export function canManageWork(profile: Profile) {
  return profile.role === "admin" || profile.permissions.workAdmin === true;
}
export interface Customer {
  id: string;
  name: string;
  phone: string;
  city: string;
  tag: "trusted" | "deposit" | "prepaid";
}
export interface Department {
  id: string;
  name: string;
  kind: "fashion" | "phone" | "other";
}
export interface Order {
  items?: OrderItem[] | null;
  pricingMode?: PricingMode;
  id: string;
  number: number;
  customerId: string;
  departmentId: string;
  product: string;
  details: string;
  batch: string;
  quantity: number;
  total: number;
  cost: number | null;
  currency: Currency;
  status: Status;
  paymentMethod: "full" | "deposit" | "delivery";
  image?: string;
  createdAt: string;
  createdBy: string;
}
export interface Payment {
  id: string;
  orderId: string;
  amount: number;
  receipt?: string;
  createdAt: string;
  createdBy: string;
}
export interface Expense {
  id: string;
  title: string;
  amount: number;
  currency: Currency;
  createdAt: string;
  createdBy: string;
}
export interface Activity {
  protected?: boolean;
  id: string;
  text: string;
  user: string;
  createdAt: string;
  kind: "order" | "payment" | "system";
}
export type TrashKind =
  "order" | "customer" | "payment" | "expense" | "activity";
export interface TrashRecord {
  id: string;
  kind: TrashKind;
  title: string;
  deletedAt: string;
  deletedBy: string;
  amount: number | null;
  currency: Currency | null;
  orderCount: number;
  paymentCount: number;
  blockedReason: string | null;
}
export type FrozenInvoice = {
  order: Order;
  customer: Customer;
  price: import("./v2/invoice-pricing").InvoicePrice;
  approvedAt: string;
};
export interface AppData {
  invoices?: Record<string, FrozenInvoice>;
  itemImagesReady?: boolean;
  trash?: TrashRecord[];
  integration?: { telegramConfigured: boolean; pendingImages: number };
  orders: Order[];
  customers: Customer[];
  departments: Department[];
  payments: Payment[];
  expenses: Expense[];
  activities: Activity[];
  profiles: Profile[];
}
export const currencyLabel: Record<Currency, string> = {
  SAR: "ر.س",
  YER: "ر.ي",
  USD: "$",
};
export const statusLabel: Record<Status, string> = {
  pending: "قيد التجهيز",
  shipping: "في الشحن",
  completed: "مكتمل",
  cancelled: "ملغي",
};
export const tagLabel = {
  trusted: "عميل موثوق",
  deposit: "عربون فقط",
  prepaid: "دفع كامل مقدم",
};
export const money = (value: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
export const businessDateKey = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Aden",
  }).formatToParts(date);
  return ["year", "month", "day"]
    .map((type) => parts.find((p) => p.type === type)!.value)
    .join("-");
};
export const businessDayStart = (daysAgo = 0) =>
  Date.parse(`${businessDateKey(new Date())}T00:00:00+03:00`) -
  daysAgo * 86400000;
export const dateLabel = (date: string) =>
  new Intl.DateTimeFormat("ar", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Aden",
  }).format(new Date(date));
export const paidFor = (orderId: string, payments: Payment[]) =>
  payments
    .filter((p) => p.orderId === orderId)
    .reduce((sum, p) => sum + p.amount, 0);
export const remaining = (order: Order, payments: Payment[]) =>
  Math.max(0, order.total - paidFor(order.id, payments));
export function totals(data: AppData, currency: Currency, since?: number) {
  const orders = data.orders.filter(
    (o) =>
      o.currency === currency &&
      o.status !== "cancelled" &&
      (!since || new Date(o.createdAt).getTime() >= since),
  );
  const sales = orders.reduce((s, o) => s + o.total, 0);
  const paid = orders.reduce((s, o) => s + paidFor(o.id, data.payments), 0);
  const expenses = data.expenses
    .filter(
      (e) =>
        e.currency === currency &&
        (!since || new Date(e.createdAt).getTime() >= since),
    )
    .reduce((s, e) => s + e.amount, 0);
  const unknownCosts = orders.filter((o) => o.cost === null).length;
  const profit =
    orders
      .filter((o) => o.cost !== null)
      .reduce((s, o) => s + o.total - o.cost!, 0) - expenses;
  return {
    sales,
    paid,
    due: sales - paid,
    profit,
    expenses,
    unknownCosts,
    count: orders.length,
  };
}
export function validatePayment(
  order: Order,
  payments: Payment[],
  amount: number,
) {
  if (order.status === "cancelled")
    throw new Error("لا يمكن تسجيل دفعة لطلب ملغي");
  if (!Number.isFinite(amount) || amount <= 0)
    throw new Error("أدخل مبلغاً صحيحاً أكبر من صفر");
  if (amount > remaining(order, payments) + 0.001)
    throw new Error("المبلغ أكبر من المتبقي على الطلب");
}
export function orderProductsText(order: Order) {
  return order.items?.length
    ? order.items
        .map(
          (item, i) =>
            `${i + 1}. ${item.name}${item.details ? ` · ${item.details}` : ""} · الكمية: ${item.quantity}${order.pricingMode === "per_item" && item.unitPrice !== null ? ` · سعر الوحدة: ${money(item.unitPrice)} ${currencyLabel[order.currency]} · المجموع: ${money((Math.round(item.unitPrice * 100) * item.quantity) / 100)} ${currencyLabel[order.currency]}` : ""}`,
        )
        .join("\n")
    : `${order.product}\n${order.details}`;
}
export function invoiceText(
  order: Order,
  customer: Customer,
  payments: Payment[],
) {
  const products = orderProductsText(order);
  return `*${BRAND_NAME}* ✨\nفاتورة #AS-${order.number}\nمرحباً ${customer.name} 🌷\n\n${products}\nالكمية: ${order.quantity}\nالإجمالي: ${money(order.total)} ${currencyLabel[order.currency]}\nالمدفوع: ${money(paidFor(order.id, payments))} ${currencyLabel[order.currency]}\nالمتبقي: ${money(remaining(order, payments))} ${currencyLabel[order.currency]}\nحالة الطلب: ${statusLabel[order.status]}\n\nشكراً لثقتك بـ ${BRAND_NAME}، نسعد دائماً بخدمتك 💜`;
}
export function whatsappLink(phone: string, text: string) {
  let number = phone.replace(/\D/g, "");
  if (number.startsWith("00")) number = number.slice(2);
  if (number.length === 9) number = `967${number}`;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
export const emptyData: AppData = {
  orders: [],
  customers: [],
  departments: [],
  payments: [],
  expenses: [],
  activities: [],
  profiles: [],
};
export const uid = () => crypto.randomUUID();
