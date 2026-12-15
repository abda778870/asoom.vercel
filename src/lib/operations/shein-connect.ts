/** Admin-only, read-only hand-off. Never writes reservations or a supplier cart. */
import { createHash } from "node:crypto";
import type { Profile } from "../domain";
import type { State } from "./store";
import { purchaseOverview } from "./purchase-overview";

export function sheinConnectPlan(state: State, actor: Profile) {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  const items = purchaseOverview(state, actor)
    .groups.flatMap((g) =>
      g.owners
        .filter((o) => o.eligible)
        .map((o) => {
          let url = "";
          try {
            const u = new URL(g.url);
            if (
              u.protocol === "https:" &&
              !u.username &&
              !u.password &&
              !u.port &&
              /(^|\.)shein\.com$/i.test(u.hostname)
            ) {
              const id =
                u.pathname.match(/-p-(\d{1,30})(?:\.html)?\/?$/i)?.[1] ||
                (/^\d{1,30}$/.test(u.searchParams.get("goods_id") || "")
                  ? u.searchParams.get("goods_id")
                  : "");
              // Export only canonical product URLs: no referrals, session or tracking query values.
              if (id) url = `https://${u.hostname}/item-p-${id}.html`;
            }
          } catch {
            /* A missing/unsupported link remains a manual review item. */
          }
          const quantity = o.quantity - o.purchased;
          const content = {
            orderId: o.orderId,
            orderNumber: o.orderNumber,
            lineId: o.lineId,
            title: g.name,
            size: g.size,
            color: g.color,
            sku: g.sku,
            currency: g.currency,
            quantity,
            url,
          };
          return {
            id: createHash("sha256")
              .update(JSON.stringify(content))
              .digest("hex"),
            ...content,
          };
        }),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  if (items.length > 1000) throw Error("CONNECT_PLAN_LIMIT");
  return {
    format: "asoom-shein-connect-1" as const,
    mode: "assisted-only" as const,
    planId: createHash("sha256").update(JSON.stringify(items)).digest("hex"),
    generatedAt: new Date().toISOString(),
    items,
  };
}
