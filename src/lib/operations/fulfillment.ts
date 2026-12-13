import type { Flow } from "./store";
/** Product quantities come only from actual delivery. Fees require separate explicit fulfilment evidence. */
export function fulfilledLineQuantity(flow: Flow, lineId: string) {
  const line = flow.price.lines.find((l) => l.lineId === lineId);
  if (!line) return 0;
  if (line.feeClass !== "product")
    return flow.fulfilledFees?.[lineId] ? line.quantity : 0;
  return flow.parcels
    .filter((p) => p.lineId === lineId)
    .reduce((n, p) => n + p.deliveredQuantity, 0);
}
export function fullyFulfilled(flow: Flow) {
  return flow.price.lines.every(
    (l) => fulfilledLineQuantity(flow, l.lineId) === l.quantity,
  );
}
