/** Human-reviewed cross-customer supplier allocation. One currency; existing per-order settlement remains authoritative. */
import type { State } from "./store";
import type { Profile } from "../domain";
import { variantFromDetails } from "../intake/variant";
import { advancedExecute } from "./advanced";
import { exact, text, display } from "./service";
import {
  allocateLargestRemainder,
  money,
  moneyToDecimal,
} from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
export type SupplierBatch = {
  reference: string;
  currency: string;
  at: string;
  by: string;
  orders: {
    orderId: string;
    grossMinor: string;
    couponMinor: string;
    sharedMinor: string;
    netMinor: string;
  }[];
};
export function supplierBatchCandidates(s: State, p: Profile) {
  if (!p.active || p.role !== "admin") throw Error("FORBIDDEN");
  return {
    revision: String(s.revision),
    orders: s.data.orders
      .filter(
        (o) =>
          o.status !== "cancelled" &&
          o.cost === null &&
          !s.originalConflicts?.includes(o.id),
      )
      .flatMap((o) => {
        const f = s.flows[o.id];
        if (
          !f?.approved ||
          s.advanced?.settlements.some((x) => x.orderId === o.id)
        )
          return [];
        const complete = f.lines
          .filter(
            (l) =>
              f.price.lines.find((x) => x.lineId === l.lineId)?.feeClass ===
              "product",
          )
          .every(
            (l) =>
              f.reservations
                .filter((r) => r.lineId === l.lineId)
                .reduce((n, r) => n + r.purchasedQuantity, 0) === l.quantity,
          );
        if (!complete) return [];
        return [
          {
            orderId: o.id,
            number: o.number,
            currency: o.currency,
            customerName:
              s.data.customers.find((c) => c.id === o.customerId)?.name ||
              "عميلة",
            lines: f.lines.map((l, index) => {
              const variant =
                f.products?.[l.lineId] ||
                variantFromDetails(
                  o.items?.[index]?.details || o.details || "",
                );
              return {
                lineId: l.lineId,
                name: l.name,
                quantity: l.quantity,
                size: variant.size || "",
                color: variant.color || "",
                sku: variant.sku || "",
                feeClass:
                  f.price.lines.find((x) => x.lineId === l.lineId)?.feeClass ||
                  "product",
              };
            }),
          },
        ];
      }),
  };
}
export function supplierBatchPreview(
  s: State,
  p: Profile,
  input: Record<string, unknown>,
) {
  const available = supplierBatchCandidates(s, p);
  if (input.revision !== available.revision) throw Error("STALE_REVISION");
  const currency = text(input.currency, 3);
  const reference = text(input.reference, 100);
  if (
    s.supplierBatches?.some((b) => b.reference === reference) ||
    s.advanced?.settlements.some((x) => x.invoice.id === reference)
  )
    throw Error("REFERENCE_REUSED");
  const rows = input.lines as {
    orderId: string;
    lineId: string;
    amount: string;
  }[];
  if (!Array.isArray(rows) || !rows.length || rows.length > 400)
    throw Error("INVALID_LINES");
  const ids = [...new Set(rows.map((r) => r.orderId))].sort();
  const orders = ids.map((id) => {
    const o = available.orders.find(
      (o) => o.orderId === id && o.currency === currency,
    );
    if (!o) throw Error("ORDER_NOT_READY");
    const lines = rows.filter((r) => r.orderId === id);
    if (
      lines.length !== o.lines.length ||
      new Set(lines.map((l) => l.lineId)).size !== lines.length ||
      o.lines.some((l) => !lines.some((r) => r.lineId === l.lineId))
    )
      throw Error("ALL_LINES_REQUIRED");
    return {
      orderId: id,
      grossMinor: lines
        .reduce(
          (n, l) => n + BigInt(exact(currency, l.amount).minor),
          BigInt(0),
        )
        .toString(),
    };
  });
  const gross = orders.reduce((n, o) => n + BigInt(o.grossMinor), BigInt(0));
  const coupon = exact(currency, input.coupon),
    shared = exact(currency, input.shared),
    total = exact(currency, input.total);
  if (
    gross === BigInt(0) ||
    BigInt(coupon.minor) > gross ||
    gross - BigInt(coupon.minor) !== BigInt(total.minor)
  )
    throw Error("SUPPLIER_INVOICE_MISMATCH");
  const basis = orders.map((o) => ({ key: o.orderId, weight: o.grossMinor }));
  const coupons = allocateLargestRemainder(coupon.minor, basis),
    costs = allocateLargestRemainder(shared.minor, basis);
  const allocations = orders.map((o) => {
    const couponMinor = coupons.find((x) => x.key === o.orderId)!.minor,
      sharedMinor = costs.find((x) => x.key === o.orderId)!.minor;
    return {
      ...o,
      couponMinor,
      sharedMinor,
      netMinor: (BigInt(o.grossMinor) - BigInt(couponMinor)).toString(),
    };
  });
  return {
    reference,
    currency,
    allocations,
    summary: allocations.map((o) => ({
      orderId: o.orderId,
      number: available.orders.find((x) => x.orderId === o.orderId)!.number,
      gross: display(money(currency, BigInt(o.grossMinor))),
      coupon: display(money(currency, BigInt(o.couponMinor))),
      shared: display(money(currency, BigInt(o.sharedMinor))),
      cost: display(
        money(currency, BigInt(o.netMinor) + BigInt(o.sharedMinor)),
      ),
    })),
    rule: "الكوبون والتكلفة المشتركة يوزعان نسبيًا على إجمالي تكلفة كل طلب قبل الخصم، بأكبر باقي ومفتاح الطلب الثابت؛ ثم يوزع محرك المطابقة حصة كل طلب على بنوده. لا تعديل لفواتير العميلات ولا تحصيل أو دفع آلي.",
  };
}
export function settleSupplierBatch(
  s: State,
  p: Profile,
  input: Record<string, unknown>,
) {
  const preview = supplierBatchPreview(s, p, input);
  const work = structuredClone(s);
  const exponent = currencyExponent(preview.currency);
  const decimal = (minor: string) =>
    moneyToDecimal(money(preview.currency, BigInt(minor)), exponent);
  for (const o of preview.allocations) {
    advancedExecute(work, p, {
      orderId: o.orderId,
      revision: String(work.revision),
      actionId: "supplier.match",
      values: {
        reference: preview.reference + ":" + o.orderId,
        lines: JSON.stringify(
          (input.lines as { orderId: string; lineId: string; amount: string }[])
            .filter((l) => l.orderId === o.orderId)
            .map((l) => ({ lineId: l.lineId, amount: l.amount })),
        ),
        total: decimal(o.netMinor),
        coupon: decimal(o.couponMinor),
        shared: decimal(o.sharedMinor),
      },
    });
  }
  (work.supplierBatches ??= []).push({
    reference: preview.reference,
    currency: preview.currency,
    at: new Date().toISOString(),
    by: p.id,
    orders: preview.allocations,
  });
  Object.assign(s, work);
  return {
    confirmed: true as const,
    message:
      "حُفظت مطابقة فاتورة المورد وتوزيعها على الطلبات دون تغيير فواتير العميلات.",
    summary: preview.summary,
  };
}
