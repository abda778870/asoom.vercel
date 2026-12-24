/** Read-only projection of the existing reservation/payment engines. No supplier calls or new ledger. */
import { productIdentity } from "../intake/product";
import { canManageWork, type Profile } from "../domain";
import type { State } from "./store";
import { exactVariantKey, variantFromDetails } from "../intake/variant";
import { exact, display } from "./service";
import { units } from "../v2/exact-money";
export type PurchaseOwner = {
  basket?: boolean;
  ticket?: string;
  cartStatus?: "added" | "unavailable" | "pending";
  orderId: string;
  orderNumber: number;
  customerId: string;
  customerName: string;
  lineId: string;
  itemIndex: number;
  quantity: number;
  reserved: number;
  purchased: number;
  available: number;
  pendingPurchase: number;
  eligible: boolean;
  blockedReason: string;
  reference: string[];
  approvedSaleNet: string;
  referencePrice: string;
};
export type PurchaseVariant = {
  key: string;
  name: string;
  size: string;
  color: string;
  sku: string;
  url: string;
  currency: string;
  exact: boolean;
  owners: PurchaseOwner[];
};
export function purchaseOverview(state: State, actor: Profile) {
  if (!actor.active || !(canManageWork(actor) || actor.permissions.add))
    throw Error("FORBIDDEN");
  const groups = new Map<string, PurchaseVariant>();
  const conflicts = new Set(state.originalConflicts || []);
  const customers = new Map(state.data.customers.map((c) => [c.id, c.name]));
  const payments = new Map<string, typeof state.data.payments>();
  for (const payment of state.data.payments) {
    const list = payments.get(payment.orderId) || [];
    list.push(payment);
    payments.set(payment.orderId, list);
  }
  for (const order of state.data.orders) {
    if (order.status === "cancelled") continue;
    const flow = state.flows[order.id];
    if (!flow) continue;
    const paid = (payments.get(order.id) || []).reduce(
      (sum, p) => sum + units(exact(order.currency, p.amount).minor),
      BigInt(0),
    );
    const conflict = conflicts.has(order.id);
    const eligible =
      !conflict && flow.approved && paid >= units(flow.price.netTotal.minor);
    const blockedReason = conflict
      ? "تحتاج مطابقة البيانات الأصلية أولًا"
      : !flow.approved
        ? "تحتاج فاتورة معتمدة"
        : !eligible
          ? "الدفع غير مكتمل"
          : "";
    const prices = new Map(flow.price.lines.map((l) => [l.lineId, l]));
    const reservationsByLine = new Map<string, typeof flow.reservations>();
    for (const reservation of flow.reservations) {
      if (reservation.state === "released") continue;
      const list = reservationsByLine.get(reservation.lineId) || [];
      list.push(reservation);
      reservationsByLine.set(reservation.lineId, list);
    }
    flow.lines.forEach((line, index) => {
      if (prices.get(line.lineId)?.feeClass !== "product") return;
      const item = order.items?.[index],
        meta =
          flow.products?.[line.lineId] ||
          variantFromDetails(item?.details || order.details || "");
      const match = exactVariantKey(meta, order.currency),
        key = match || `unmatched:${order.id}:${line.lineId}`;
      const reservations = reservationsByLine.get(line.lineId) || [];
      const reserved = reservations.reduce((s, r) => s + r.reservedQuantity, 0),
        purchased = reservations.reduce((s, r) => s + r.purchasedQuantity, 0);
      if (purchased >= line.quantity) return;
      const group = groups.get(key) || {
        key,
        name: line.name,
        size: meta.size || "",
        color: meta.color || "",
        sku: meta.sku || "",
        url: productIdentity(meta.url || "")?.url || "",
        currency: order.currency,
        exact: !!match,
        owners: [],
      };
      group.owners.push({
        orderId: order.id,
        orderNumber: order.number,
        customerId: order.customerId,
        customerName: customers.get(order.customerId) || "العميلة",
        lineId: line.lineId,
        itemIndex: index,
        quantity: line.quantity,
        reserved,
        purchased,
        available: Math.max(0, line.quantity - reserved),
        pendingPurchase: Math.max(0, reserved - purchased),
        eligible,
        approvedSaleNet: display(prices.get(line.lineId)!.net),
        referencePrice: flow.products?.[line.lineId]?.referencePrice
          ? `${flow.products[line.lineId].referencePrice} ${flow.products[line.lineId].referenceCurrency || "عملة غير محددة"}`
          : "غير مسجل",
        blockedReason,
        reference: reservations
          .map((r) => r.supplierRef)
          .filter((r): r is string => !!r),
      });
      groups.set(key, group);
    });
  }
  return { revision: String(state.revision), groups: [...groups.values()] };
}
