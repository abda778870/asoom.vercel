/** Net invoices are separate immutable financial documents; original gross order rows/constraints stay intact. */
import type { AppData, Profile } from "../domain";
import type { OperationsQuery } from "./database";
import type { State, Flow } from "./store";
import { decimalToMoney, moneyToDecimal, units } from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
import { canonicalOriginalJson } from "./original-data";

export function applyEngineInvoiceView(state: State) {
  for (const order of state.data.orders) {
    const flow = state.flows[order.id];
    if (flow)
      order.total = Number(
        moneyToDecimal(flow.price.netTotal, currencyExponent(order.currency)),
      );
  }
  return state;
}
function validatePrice(flow: Flow, gross: number, code: string) {
  const expected = decimalToMoney(String(gross), code, currencyExponent(code));
  const p = flow.price;
  if (
    [p.grossTotal, p.netTotal, p.discountTotal].some(
      (m) => m.currency !== code,
    ) ||
    p.grossTotal.minor !== expected.minor ||
    units(p.netTotal.minor) + units(p.discountTotal.minor) !==
      units(p.grossTotal.minor) ||
    p.lines.reduce((s, l) => s + units(l.net.minor), BigInt(0)) !==
      units(p.netTotal.minor)
  )
    throw Error("INVOICE_PROJECTION_MISMATCH");
}

export async function projectInvoiceChanges(
  tx: OperationsQuery,
  original: AppData,
  before: State,
  next: State,
  actor?: Profile,
): Promise<AppData> {
  const relational = structuredClone(next.data);
  for (const order of relational.orders) {
    const old = original.orders.find((o) => o.id === order.id);
    const flow = next.flows[order.id];
    if (!old || !flow) continue;
    const previous = before.flows[order.id];
    const changed =
      canonicalOriginalJson(previous?.price) !==
      canonicalOriginalJson(flow.price);
    // A reviewed edit to an unapproved order creates a new flow, and is an ordinary gross-order edit.
    const revisedLines =
      previous &&
      canonicalOriginalJson(previous.lines) !==
        canonicalOriginalJson(flow.lines);
    if (revisedLines) {
      if (previous.approved) throw Error("APPROVED_INVOICE_LOCKED");
      validatePrice(flow, order.total, order.currency);
      continue;
    }
    validatePrice(flow, old.total, old.currency);
    if (changed && actor?.role !== "admin") throw Error("FORBIDDEN");
    const logicalNet = Number(
      moneyToDecimal(flow.price.netTotal, currencyExponent(order.currency)),
    );
    if (order.total !== logicalNet) throw Error("INVOICE_NET_VIEW_MISMATCH");
    order.total = old.total; // Preserve the original gross total and original per-item prices.
    if (
      previous?.approved &&
      canonicalOriginalJson(previous) !== canonicalOriginalJson(flow)
    ) {
      // Fulfilment/transfers may evolve; the approved price/document themselves never do.
      if (
        canonicalOriginalJson(previous.pricingPolicy) !==
          canonicalOriginalJson(flow.pricingPolicy) ||
        canonicalOriginalJson(previous.price) !==
          canonicalOriginalJson(flow.price) ||
        canonicalOriginalJson(previous.document) !==
          canonicalOriginalJson(flow.document) ||
        previous.approvedAt !== flow.approvedAt ||
        previous.approvedBy !== flow.approvedBy ||
        previous.approvalReason !== flow.approvalReason ||
        !flow.approved
      )
        throw Error("APPROVED_INVOICE_LOCKED");
    }
    if (flow.approved && !previous?.approved) {
      if (
        !actor?.active ||
        actor.role !== "admin" ||
        flow.approvedBy !== actor.id ||
        !flow.approvalReason?.trim() ||
        !flow.document ||
        !flow.approvedAt
      )
        throw Error("INVOICE_APPROVAL_REQUIRED");
      if (
        flow.document.order.id !== order.id ||
        flow.document.order.total !== logicalNet
      )
        throw Error("INVOICE_DOCUMENT_MISMATCH");
      const snapshot = {
        order: flow.document.order,
        customer: flow.document.customer,
        price: flow.price,
        approvedAt: flow.approvedAt,
        approvedBy: flow.approvedBy,
        reason: flow.approvalReason,
      };
      await tx.query(
        "insert into invoice_projection(order_id,currency,gross_minor,net_minor,discount_minor,approved_by,reason,snapshot) values($1,$2,$3,$4,$5,$6,$7,$8::jsonb)",
        [
          order.id,
          order.currency,
          flow.price.grossTotal.minor,
          flow.price.netTotal.minor,
          flow.price.discountTotal.minor,
          actor.id,
          flow.approvalReason,
          JSON.stringify(snapshot),
        ],
      );
    }
  }
  return relational;
}
