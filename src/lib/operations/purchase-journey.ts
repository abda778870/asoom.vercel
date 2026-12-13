/** One supplier-opening queue; opening/reviewing a link never confirms purchase. */
import { purchaseOverview } from "./purchase-overview";
import { body, reply } from "./http";
import { readState, transact } from "./store";
import { text } from "./service";
import type { Profile } from "../domain";
export type PurchaseJourney = {
  version: number;
  currentId: string;
  visited: Record<string, string>;
  at: string;
};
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
    currentId = text(p.currentId, 3000);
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
        const currentRows = purchaseOverview(state, actor).groups.flatMap((g) =>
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
        const next = { version: current.version + 1, currentId, visited, at };
        state.purchaseJourneys = {
          ...state.purchaseJourneys,
          [actor.id]: next,
        };
        return { confirmed: true, saved: next };
      },
    ),
  );
}
