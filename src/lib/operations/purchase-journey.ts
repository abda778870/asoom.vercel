/** One supplier-opening queue; opening/reviewing a link never confirms purchase. */
import { createHash } from "node:crypto";
import {
  purchaseOverview,
  type PurchaseOwner,
  type PurchaseVariant,
} from "./purchase-overview";
import { body, reply } from "./http";
import { readState, transact } from "./store";
import { text } from "./service";
import type { Profile } from "../domain";
export type PurchaseJourney = {
  version: number;
  currentId: string;
  cart?: Record<string, "added" | "unavailable">;
  visited: Record<string, string>;
  at: string;
};
// A change of variant, customer, or outstanding quantity invalidates a manual tick.
function ticket(group: PurchaseVariant, o: PurchaseOwner) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        o.orderId,
        o.lineId,
        o.customerId,
        group.key,
        group.name,
        group.size,
        group.color,
        group.sku,
        group.url,
        group.currency,
        o.quantity,
        o.purchased,
      ]),
    )
    .digest("hex");
}
export function shoppingList(
  state: Parameters<typeof purchaseOverview>[0],
  actor: Profile,
) {
  const overview = purchaseOverview(state, actor);
  if (actor.role !== "admin") return overview;
  const saved = state.purchaseJourneys?.[actor.id];
  return {
    ...overview,
    cartVersion: saved?.version ?? 0,
    groups: overview.groups.map((group) => ({
      ...group,
      owners: group.owners.map((o) => {
        if (!o.eligible) return o;
        const key = ticket(group, o);
        return {
          ...o,
          ticket: key,
          cartStatus: saved?.cart?.[key] ?? "pending",
        };
      }),
    })),
  };
}
export async function journeyHttp(request: Request, actor: Profile) {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  const s = await readState();
  const rows = purchaseOverview(s, actor).groups.flatMap((g) =>
    g.owners
      .filter((o) => o.eligible)
      .map((o) => ({
        id: JSON.stringify([g.key, o.orderId, o.lineId]),
        // Do not repeat all owners inside each owner row (quadratic response size).
        group: { ...g, owners: [] },
        owner: o,
      })),
  );
  const saved = s.purchaseJourneys?.[actor.id] || {
    version: 0,
    currentId: rows[0]?.id || "",
    visited: {},
    at: "",
  };
  if (request.method === "GET")
    return reply({
      rows,
      saved: {
        ...saved,
        currentId: rows.some((r) => r.id === saved.currentId)
          ? saved.currentId
          : rows[0]?.id || "",
      },
    });
  if (request.method !== "POST") throw Error("NOT_FOUND");
  const p = await body(request),
    currentId = p.ticket !== undefined ? "" : text(p.currentId, 3000);
  return reply(
    await transact(
      actor,
      text(p.operationId, 100),
      p,
      "purchase.journey",
      actor.id,
      (state) => {
        const current = state.purchaseJourneys?.[actor.id] || {
          version: 0,
          currentId: "",
          visited: {},
          at: "",
        };
        if (p.version !== current.version) throw Error("REVISION_CONFLICT");
        const groups = purchaseOverview(state, actor).groups;
        if (p.ticket !== undefined) {
          const keys = new Set(
            groups.flatMap((g) =>
              g.owners.filter((o) => o.eligible).map((o) => ticket(g, o)),
            ),
          );
          if (typeof p.ticket !== "string" || !keys.has(p.ticket))
            throw Error("QUEUE_CHANGED_REFRESH_REQUIRED");
          if (
            p.status !== "pending" &&
            p.status !== "unavailable" &&
            p.status !== "added"
          )
            throw Error("INVALID_CART_STATUS");
          const cart = Object.fromEntries(
            Object.entries(current.cart ?? {}).filter(([id]) => keys.has(id)),
          );
          if (p.status === "pending") delete cart[p.ticket];
          else cart[p.ticket] = p.status;
          const next = {
            ...current,
            cart,
            version: current.version + 1,
            at: new Date().toISOString(),
          };
          state.purchaseJourneys = {
            ...state.purchaseJourneys,
            [actor.id]: next,
          };
          return { confirmed: true, version: next.version };
        }
        const currentRows = groups.flatMap((g) =>
          g.owners
            .filter((o) => o.eligible)
            .map((o) => JSON.stringify([g.key, o.orderId, o.lineId])),
        );
        if (!currentRows.includes(currentId))
          throw Error("QUEUE_CHANGED_REFRESH_REQUIRED");
        const visited = { ...current.visited },
          at = new Date().toISOString();
        if (p.reviewedId) {
          const reviewed = text(p.reviewedId, 3000);
          if (!currentRows.includes(reviewed))
            throw Error("QUEUE_CHANGED_REFRESH_REQUIRED");
          visited[reviewed] = at;
        }
        const next = {
          ...current,
          version: current.version + 1,
          currentId,
          visited,
          at,
        };
        state.purchaseJourneys = {
          ...state.purchaseJourneys,
          [actor.id]: next,
        };
        return { confirmed: true, saved: next };
      },
    ),
  );
}
