import {
  type AppData,
  type Currency,
  type Customer,
  type Order,
  type Payment,
  customerDetails,
  paidFor,
  remaining,
  statusLabel,
} from "./domain";
import { BRAND_NAME } from "./brand";

export type DocumentRow = {
  key: string;
  index: number;
  name: string;
  details: string;
  imageUrl?: string;
  reference?: string;
  quantity?: number;
  unitPrice?: number | null;
  amount?: number;
  paid?: number;
  due?: number;
  continuation?: boolean;
};
export type SalesDocument = {
  kind: "invoice" | "statement";
  title: string;
  reference: string;
  fileBase: string;
  customer: Customer;
  currency: Currency;
  issuedAt: string;
  total: number;
  paid: number;
  due: number;
  perItem: boolean;
  note: string;
  legacyImage?: string;
  rows: DocumentRow[];
};
export const DOCUMENT_ROWS_PER_PAGE = 10;

export function orderDocument(
  order: Order,
  customer: Customer,
  payments: Payment[],
): SalesDocument {
  const items = order.items?.length
    ? order.items
    : [
        {
          name: order.product,
          details: order.details,
          quantity: order.quantity,
          unitPrice: null,
        },
      ];
  const rows: DocumentRow[] = items.map((item, index) => ({
    key: `item-${index}`,
    index: index + 1,
    name: item.name,
    details: customerDetails(item.details),
    imageUrl: item.imageUrl,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    amount:
      order.pricingMode === "per_item" && item.unitPrice !== null
        ? (Math.round(item.unitPrice * 100) * item.quantity) / 100
        : undefined,
  }));
  if (order.items?.length && customerDetails(order.details))
    rows.push({
      key: "order-notes",
      index: 0,
      name: "ملاحظات الطلب",
      details: customerDetails(order.details),
    });
  return {
    kind: "invoice",
    title: "فاتورة",
    reference: `AS-${order.number}`,
    fileBase: `AS-${order.number}`,
    customer,
    currency: order.currency,
    issuedAt: order.createdAt,
    total: order.total,
    paid: paidFor(order.id, payments),
    due: remaining(order, payments),
    perItem: order.pricingMode === "per_item",
    note: `${statusLabel[order.status]} · عدد القطع: ${order.quantity}${order.batch ? ` · الدفعة: ${order.batch}` : ""}`,
    legacyImage: order.image,
    rows,
  };
}
export function statementCurrencies(
  data: AppData,
  customerId: string,
): Currency[] {
  return (["SAR", "YER", "USD"] as Currency[]).filter((currency) =>
    data.orders.some(
      (o) =>
        o.customerId === customerId &&
        o.currency === currency &&
        o.status !== "cancelled",
    ),
  );
}
export function customerStatement(
  data: AppData,
  customer: Customer,
  currency: Currency,
  issuedAt: string,
): SalesDocument {
  const orders = data.orders
    .filter(
      (o) =>
        o.customerId === customer.id &&
        o.currency === currency &&
        o.status !== "cancelled",
    )
    .sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.number - b.number,
    );
  const rows = orders.map((order, index): DocumentRow => ({
    key: order.id,
    index: index + 1,
    reference: `AS-${order.number}`,
    name: order.product,
    details: `${statusLabel[order.status]} · ${order.quantity} قطعة`,
    imageUrl: order.image || order.items?.find((i) => i.imageUrl)?.imageUrl,
    amount: order.total,
    paid: paidFor(order.id, data.payments),
    due: remaining(order, data.payments),
  }));
  const sum = (key: "amount" | "paid" | "due") =>
    rows.reduce((n, row) => n + Math.round((row[key] || 0) * 100), 0) / 100;
  return {
    kind: "statement",
    title: "كشف حساب عميل",
    reference: `ST-${customer.id.slice(0, 8)}-${currency}`,
    fileBase: `Statement-${customer.id.slice(0, 8)}-${currency}`,
    customer,
    currency,
    issuedAt,
    total: sum("amount"),
    paid: sum("paid"),
    due: sum("due"),
    perItem: false,
    note: `${orders.length} طلب · الطلبات الملغاة والسلة غير مشمولة. الوصف مختصر؛ تفاصيل المنتجات في فاتورة كل طلب.`,
    rows,
  };
}
/** Split optional long text into labelled continuation rows, preserving every character and charging only once. */
export function documentPages(doc: SalesDocument): DocumentRow[][] {
  const parts: DocumentRow[] = [];
  for (const row of doc.rows) {
    const segments =
      typeof Intl.Segmenter === "function"
        ? Array.from(
            new Intl.Segmenter("ar", { granularity: "grapheme" }).segment(
              row.details,
            ),
            (part) => part.segment,
          )
        : Array.from(row.details);
    const chunks: string[] = [];
    let chunk = "",
      length = 0,
      lines = 0;
    for (const segment of segments) {
      chunk += segment;
      length++;
      if (segment.includes("\n")) lines++;
      if (length >= 120 || lines >= 4) {
        chunks.push(chunk);
        chunk = "";
        length = 0;
        lines = 0;
      }
    }
    if (chunk || !chunks.length) chunks.push(chunk);
    for (let i = 0; i < chunks.length; i++)
      parts.push(
        i === 0
          ? { ...row, details: chunks[0] }
          : {
              ...row,
              key: `${row.key}-continued-${i}`,
              details: chunks[i],
              continuation: true,
              quantity: undefined,
              unitPrice: undefined,
              amount: undefined,
              paid: undefined,
              due: undefined,
              imageUrl: undefined,
            },
      );
  }
  const pages: DocumentRow[][] = [];
  let page: DocumentRow[] = [];
  let height = 0;
  for (const row of parts) {
    const estimated = Math.max(
      44,
      Math.ceil(row.name.length / 20) * 16 +
        row.details
          .split("\n")
          .reduce(
            (sum, line) => sum + Math.max(1, Math.ceil(line.length / 26)) * 12,
            0,
          ) +
        8,
    );
    if (
      page.length &&
      (page.length === DOCUMENT_ROWS_PER_PAGE || height + estimated > 450)
    ) {
      pages.push(page);
      page = [];
      height = 0;
    }
    page.push(row);
    height += estimated;
  }
  if (page.length) pages.push(page);
  return pages;
}
export function documentGreeting(doc: SalesDocument) {
  return `مرحباً ${doc.customer.name.trim()} 🌷\nمعك ${BRAND_NAME} 💜\nجهزنا لك ${doc.title} (${doc.reference}) بعملة ${doc.currency}، وسنرفقه لك في الرسالة التالية.\nشكراً لثقتك بنا.`;
}
