import { cartKey, sharedCart } from "../intake/shared-cart";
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
import { canManageWork, type Profile } from "../domain";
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
  if (!canManageWork(actor)) return overview;
  const saved = state.purchaseJourneys?.[actor.id];
  const buckets = new Map<
    string,
    { url: string; blocked: boolean; lines: string[]; count: number }
  >();
  const owners = new Map(
    overview.groups.flatMap((g) =>
      g.owners.map(
        (o) => [JSON.stringify([o.orderId, o.lineId]), { o, g }] as const,
      ),
    ),
  );
  for (const [orderId, flow] of Object.entries(state.flows)) {
    for (const [lineId, raw] of Object.entries(flow.sharedCarts || {})) {
      const url = sharedCart(raw),
        key = cartKey(url);
      if (!key) continue;
      const basket = buckets.get(key) || {
        url,
        blocked: false,
        lines: [],
        count: 0,
      };
      const found = owners.get(JSON.stringify([orderId, lineId]));
      if (!found?.o.eligible || found.o.purchased > 0) basket.blocked = true;
      else {
        const id = ticket(found.g, found.o);
        basket.lines.push(id);
        if (
          Object.values(state.purchaseJourneys ?? {}).some((j) => j.cart?.[id])
        )
          basket.blocked = true;
        basket.count += found.o.quantity;
      }
      buckets.set(key, basket);
    }
  }
  const linked = new Map<string, string>();
  const sharedBaskets = Array.from(buckets.entries()).flatMap(([code, b]) => {
    if (b.blocked || !b.lines.length) return [];
    const id = createHash("sha256").update(code).digest("hex");
    const signature = createHash("sha256")
      .update(JSON.stringify([...b.lines].sort()))
      .digest("hex");
    const action = state.basketActions?.[id];
    const status = action?.status ?? "ready";
    for (const key of b.lines) linked.set(key, status);
    return [
      {
        id,
        signature,
        lines: b.lines,
        count: b.count,
        status,
        version: action?.version ?? 0,
        at: action?.at,
        canConfirm:
          status === "held" &&
          action?.actor === actor.id &&
          signature === action.signature,
        canRelease:
          status === "held" &&
          (action?.actor === actor.id || actor.role === "admin"),
      },
    ];
  });
  return {
    ...overview,
    sharedBaskets,
    cartVersion: saved?.version ?? 0,
    groups: overview.groups.map((group) => ({
      ...group,
      owners: group.owners.map((o) => {
        if (!o.eligible) return o;
        const key = ticket(group, o);
        if (actor.role !== "admin" && !linked.has(key)) return o;
        return {
          ...o,
          ticket: key,
          basket: linked.has(key),
          cartStatus:
            linked.get(key) === "added"
              ? ("added" as const)
              : (saved?.cart?.[key] ?? "pending"),
        };
      }),
    })),
  };
}
export async function basketHttp(request: Request, actor: Profile) {
  if (!actor.active || !canManageWork(actor) || request.method !== "POST")
    throw Error("FORBIDDEN");
  const p = await body(request),
    id = text(p.id, 64);
  let url = "";
  const result = await transact(
    actor,
    text(p.operationId, 100),
    p,
    "purchase.basket",
    id,
    (state) => {
      const list = shoppingList(state, actor);
      const basket =
        "sharedBaskets" in list && list.sharedBaskets.find((b) => b.id === id);
      if (
        !basket ||
        basket.signature !== p.signature ||
        basket.version !== p.version
      )
        throw Error("REVISION_CONFLICT");
      let status: "ready" | "held" | "added";
      if (p.action === "open" && basket.status === "ready") {
        for (const flow of Object.values(state.flows)) {
          const value = Object.values(flow.sharedCarts ?? {}).find(
            (v) => createHash("sha256").update(cartKey(v)).digest("hex") === id,
          );
          if (value) {
            url = sharedCart(value);
            break;
          }
        }
        if (!url) throw Error("INVALID_SHARED_CART");
        status = "held";
      } else if (p.action === "confirm" && basket.canConfirm) status = "added";
      else if (p.action === "release" && basket.canRelease) status = "ready";
      else throw Error("REVISION_CONFLICT");
      (state.basketActions ??= {})[id] = {
        status,
        actor: actor.id,
        version: basket.version + 1,
        at: new Date().toISOString(),
        signature: basket.signature,
      };
      return { status };
    },
  );
  // The cached operation result never reissues the external URL.
  return reply({ ...result, ...(url ? { url } : {}) });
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
          const list = shoppingList(state, actor);
          if (
            "sharedBaskets" in list &&
            list.sharedBaskets.some((b) => b.lines.some((k) => k === p.ticket))
          )
            throw Error("BASKET_ACTION_REQUIRED");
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
