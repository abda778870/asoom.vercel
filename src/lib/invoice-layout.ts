import type { Order } from "./domain";
import type { OrderItem } from "./order-items";
import { DOCUMENT_ROWS_PER_PAGE } from "./sales-document";

export const INVOICE_ITEMS_PER_PAGE = DOCUMENT_ROWS_PER_PAGE;
/** Presentation only: never change persisted items, totals, quantities or pricing. */
export function invoicePages(order: Order): OrderItem[][] {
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
  const pages: OrderItem[][] = [];
  for (let i = 0; i < items.length; i += INVOICE_ITEMS_PER_PAGE)
    pages.push(items.slice(i, i + INVOICE_ITEMS_PER_PAGE));
  return pages;
}
export function invoiceImageName(number: number, page: number, count: number) {
  return `AS-${number}${count > 1 ? `-${page}-of-${count}` : ""}.png`;
}
