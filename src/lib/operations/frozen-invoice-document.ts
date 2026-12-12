import type { AppData, Order, Customer } from "../domain";
import type { InvoicePrice } from "../v2/invoice-pricing";
export type FrozenInvoice = {
  order: Order;
  customer: Customer;
  price: InvoicePrice;
  approvedAt: string;
};
import { orderDocument } from "../sales-document";
import { moneyToDecimal } from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";

/** One frozen projection for original SalesApp and engines; gross unit prices stay explicit. */
export function frozenInvoiceDocument(
  invoice: FrozenInvoice,
  payments: AppData["payments"],
) {
  const doc = orderDocument(invoice.order, invoice.customer, payments);
  const exponent = currencyExponent(invoice.order.currency);
  doc.note = `فاتورة معتمدة ${invoice.approvedAt} · خصم مثبت ${moneyToDecimal(invoice.price.discountTotal, exponent)} ${invoice.order.currency} · أسعار الوحدة قبل الخصم`;
  if (invoice.order.pricingMode === "per_item")
    doc.rows = doc.rows.map((row, index) => {
      const line = invoice.price.lines[index];
      return line
        ? {
            ...row,
            amount: Number(moneyToDecimal(line.net, exponent)),
            details:
              row.details +
              ` · الخصم الموزع: ${moneyToDecimal({ currency: invoice.order.currency, minor: (BigInt(line.lineDiscount.minor) + BigInt(line.invoiceDiscountShare.minor)).toString() }, exponent)}`,
          }
        : row;
    });
  return doc;
}
