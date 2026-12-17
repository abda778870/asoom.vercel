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
  taskOnly?: boolean;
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
export interface AppData {
  invoices?: Record<
    string,
    import("./operations/frozen-invoice-document").FrozenInvoice
  >;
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
export function validAmount(value: unknown): value is number {
  return (
    typeof value === "number" &&
    value > 0 &&
    value < 100000000000 &&
    Math.round(value * 100) / 100 === value
  );
}
const cents = (value: number) => Math.round(value * 100);
export function paymentIndex(payments: readonly Payment[]) {
  const index = new Map<string, number>();
  for (const p of payments)
    index.set(p.orderId, (index.get(p.orderId) ?? 0) + cents(p.amount));
  return index;
}
export const paidFor = (orderId: string, payments: Payment[]) =>
  payments.reduce(
    (n, p) => (p.orderId === orderId ? n + cents(p.amount) : n),
    0,
  ) / 100;
export const remaining = (order: Order, payments: Payment[]) =>
  Math.max(0, cents(order.total) - cents(paidFor(order.id, payments))) / 100;
export function totals(
  data: AppData,
  currency: Currency,
  since?: number,
  index = paymentIndex(data.payments),
) {
  let sales = 0,
    paid = 0,
    due = 0,
    credit = 0,
    margin = 0,
    unknownCosts = 0,
    count = 0,
    expenses = 0;
  const inPeriod = (date: string) =>
    since === undefined || Date.parse(date) >= since;
  for (const o of data.orders) {
    if (
      o.currency !== currency ||
      o.status === "cancelled" ||
      !inPeriod(o.createdAt)
    )
      continue;
    const price = cents(o.total),
      received = index.get(o.id) ?? 0;
    sales += price;
    paid += received;
    count++;
    due += Math.max(0, price - received);
    credit += Math.max(0, received - price);
    if (o.cost === null) unknownCosts++;
    else margin += price - cents(o.cost);
  }
  for (const e of data.expenses)
    if (e.currency === currency && inPeriod(e.createdAt))
      expenses += cents(e.amount);
  return {
    sales: sales / 100,
    paid: paid / 100,
    due: due / 100,
    credit: credit / 100,
    expenses: expenses / 100,
    profit: (margin - expenses) / 100,
    unknownCosts,
    count,
  };
}
export function validatePayment(
  order: Order,
  payments: Payment[],
  amount: number,
) {
  if (order.status === "cancelled")
    throw new Error("لا يمكن تسجيل دفعة لطلب ملغي");
  if (!validAmount(amount)) throw new Error("أدخل مبلغاً صحيحاً أكبر من صفر");
  if (amount > remaining(order, payments))
    throw new Error("المبلغ أكبر من المتبقي على الطلب");
}
export function customerDetails(details: string) {
  return details
    .split(" · ")
    .filter(
      (part) =>
        !/^مرجع استقبال\s*:/u.test(part.trim()) &&
        !/^https?:\/\//i.test(part.trim()),
    )
    .join(" · ");
}
export function orderProductsText(order: Order, customerCopy = false) {
  const project = (details: string) =>
    customerCopy ? customerDetails(details) : details;
  return order.items?.length
    ? order.items
        .map(
          (item, i) =>
            `${i + 1}. ${item.name}${project(item.details) ? ` · ${project(item.details)}` : ""} · الكمية: ${item.quantity}${order.pricingMode === "per_item" && item.unitPrice !== null ? ` · سعر الوحدة: ${money(item.unitPrice)} ${currencyLabel[order.currency]} · المجموع: ${money((Math.round(item.unitPrice * 100) * item.quantity) / 100)} ${currencyLabel[order.currency]}` : ""}`,
        )
        .join("\n")
    : `${order.product}\n${project(order.details)}`;
}
export function invoiceText(
  order: Order,
  customer: Customer,
  payments: Payment[],
) {
  const products = orderProductsText(order, true);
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
