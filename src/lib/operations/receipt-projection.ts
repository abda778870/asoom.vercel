/** Keep unallocated receipts out of original invoice payments while retaining the complete received amount/liability. */
import type { AppData, Profile } from "../domain";
import type { State } from "./store";
import { exact } from "./service";
import { units, moneyToDecimal, money } from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
import { canonicalOriginalJson } from "./original-data";
export function projectOriginalReceipts(
  original: AppData,
  before: State,
  next: State,
  actor?: Profile,
) {
  const saved = before.receiptApplications || [];
  if (
    canonicalOriginalJson(next.receiptApplications || []) !==
    canonicalOriginalJson(saved)
  )
    throw Error("RECEIPT_APPLICATIONS_IMMUTABLE");
  const applications = structuredClone(saved);
  const keep: AppData["payments"] = [];
  for (const payment of next.data.payments) {
    if (original.payments.some((p) => p.id === payment.id)) {
      keep.push(payment);
      continue;
    }
    const order = next.data.orders.find((o) => o.id === payment.orderId);
    const flow = next.flows[payment.orderId];
    if (!order || !flow || !actor?.active)
      throw Error("RECEIPT_PROJECTION_INVALID");
    const received = units(exact(order.currency, payment.amount).minor);
    const paid = keep
      .filter((p) => p.orderId === order.id)
      .reduce(
        (n, p) => n + units(exact(order.currency, p.amount).minor),
        BigInt(0),
      );
    const due = units(flow.price.netTotal.minor) - paid;
    const applied =
      received > (due > BigInt(0) ? due : BigInt(0))
        ? due > BigInt(0)
          ? due
          : BigInt(0)
        : received;
    const excess = received - applied;
    if (
      received <= BigInt(0) ||
      (excess > BigInt(0) &&
        (!flow.approved || units(flow.excessMinor) < excess))
    )
      throw Error("UNALLOCATED_RECEIPT_LIABILITY_REQUIRED");
    applications.push({
      id: payment.id,
      orderId: order.id,
      currency: order.currency,
      receivedMinor: received.toString(),
      appliedMinor: applied.toString(),
      excessMinor: excess.toString(),
      actorId: actor.id,
      at: payment.createdAt,
    });
    if (applied > BigInt(0))
      keep.push({
        ...payment,
        amount: Number(
          moneyToDecimal(
            money(order.currency, applied),
            currencyExponent(order.currency),
          ),
        ),
      });
  }
  next.receiptApplications = applications;
  next.data.payments = keep;
}
