import type { Customer, Order, Payment, Status } from "./domain";
import { businessDateKey } from "./domain";
import { itemSearchText } from "./order-items";

export type OrderSort = "original" | "newest" | "oldest" | "number";
export type OrderQuery = {
  text?: string;
  status?: Status | "all";
  department?: string;
  onlyDue?: boolean;
  from?: string;
  to?: string;
  sort?: OrderSort;
};

/** Search-only normalization; never rewrite stored names, numbers or invoice content. */
export function normalizeOrderSearch(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/#?\bas\s*[-#]?\s*(\d+)/g, "$1")
    .replace(/[+#()\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
  );
}

/** Read-only selection of the already-authorized legacy dataset. No storage or networking. */
export function queryOrders(
  orders: readonly Order[],
  customers: readonly Customer[],
  payments: readonly Payment[],
  query: OrderQuery,
): { orders: Order[]; dateError: string | null } {
  const from = query.from || "",
    to = query.to || "";
  if ((from && !validDay(from)) || (to && !validDay(to)))
    return { orders: [], dateError: "أدخلي تاريخاً صحيحاً للتصفية." };
  if (from && to && from > to)
    return {
      orders: [],
      dateError: "تاريخ البداية يجب ألا يكون بعد تاريخ النهاية.",
    };
  const customerIndex = new Map(
    customers.map((customer) => [customer.id, customer]),
  );
  const paid = new Map<string, number>();
  for (const payment of payments)
    paid.set(
      payment.orderId,
      (paid.get(payment.orderId) || 0) + payment.amount,
    );
  const terms = normalizeOrderSearch(query.text || "")
    .split(" ")
    .filter(Boolean);
  const result = orders.filter((order) => {
    if (query.status && query.status !== "all" && order.status !== query.status)
      return false;
    if (
      query.department &&
      query.department !== "all" &&
      order.departmentId !== query.department
    )
      return false;
    if (
      query.onlyDue &&
      Math.max(0, order.total - (paid.get(order.id) || 0)) <= 0
    )
      return false;
    if (from || to) {
      const date = new Date(order.createdAt);
      if (!Number.isFinite(date.getTime())) return false;
      const day = businessDateKey(date);
      if ((from && day < from) || (to && day > to)) return false;
    }
    const customer = customerIndex.get(order.customerId);
    const haystack = normalizeOrderSearch(
      `${order.number} ${itemSearchText(order)} ${order.batch} ${customer?.name || ""} ${customer?.phone || ""} ${customer?.city || ""}`,
    );
    return terms.every((term) => haystack.includes(term));
  });
  if (query.sort === "number") result.sort((a, b) => b.number - a.number);
  if (query.sort === "newest" || query.sort === "oldest") {
    const direction = query.sort === "newest" ? -1 : 1;
    result.sort((a, b) => {
      const left = Date.parse(a.createdAt),
        right = Date.parse(b.createdAt);
      if (!Number.isFinite(left)) return Number.isFinite(right) ? 1 : 0;
      if (!Number.isFinite(right)) return -1;
      return direction * (left - right);
    });
  }
  return { orders: result, dateError: null };
}
