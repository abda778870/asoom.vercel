import { supplierAnalysisBudget } from "../server/work-budget";
/** Admin-only intake analysis, durable metadata-only library and prospective pricing settings. */
import { operationsContext } from "./production-context";
import type { Profile } from "../domain";
import { productIdentity, type ProductAttributes } from "../intake/product";
import { variantFromDetails } from "../intake/variant";
import {
  observePublicLink,
  type LinkObservation,
} from "../intake/link-analysis";
import {
  suggestSale,
  validatePricingPolicy,
  type PricingPolicy,
} from "../intake/smart-pricing";
import { body, reply } from "./http";
import { operationsDb, readState, transact, hash, type State } from "./store";
import { text } from "./service";
import { perceptualImageHash } from "../intake/image-fingerprint";
export type LibraryEntry = Partial<ProductAttributes> & {
  key: string;
  url?: string;
  sha256?: string;
  imageHash?: string;
  category?: string;
  at: string;
};
export type IntelligenceSettings = {
  version: number;
  policies: Record<string, PricingPolicy>;
  library: Record<string, LibraryEntry>;
};
const normalize = (v: string | undefined) =>
  (v || "").trim().normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ");
/** Treat price/currency as one observation: never attach supplier currency to another amount. */
export function mergeObservedProduct(
  input: Partial<ProductAttributes> & { url?: string; uploadId?: string },
  observation?: LinkObservation,
) {
  const product = { ...input };
  for (const key of ["name", "sku"] as const)
    if (!product[key] && observation?.[key]) product[key] = observation[key];
  if (
    !product.referencePrice &&
    !product.referenceCurrency &&
    observation?.referencePrice &&
    observation.referenceCurrency
  ) {
    product.referencePrice = observation.referencePrice;
    product.referenceCurrency = observation.referenceCurrency;
  }
  return product;
}
export function canonicalProduct(url: string | undefined) {
  const p = productIdentity(url || "");
  if (!p) return "";
  if (p.supplier === "SHEIN" && p.productId) return "SHEIN:" + p.productId;
  const u = new URL(p.url);
  return u.origin + u.pathname + u.search;
}
export function libraryMatches(item: LibraryEntry, library: LibraryEntry[]) {
  const identity = canonicalProduct(item.url);
  const sku = normalize(item.sku),
    name = normalize(item.name);
  return library
    .filter((e) => e.key !== item.key)
    .flatMap((e) => {
      const reasons: string[] = [];
      if (identity && identity === canonicalProduct(e.url))
        reasons.push("رابط / معرف المنتج مطابق");
      if (sku && sku === normalize(e.sku))
        reasons.push("الكود مطابق — يلزم فحص المورد");
      if (item.sha256 && item.sha256 === e.sha256)
        reasons.push("ملف الصورة مطابق بالبصمة");
      if (
        item.imageHash &&
        e.imageHash &&
        /^[a-f0-9]{16}$/.test(item.imageHash) &&
        /^[a-f0-9]{16}$/.test(e.imageHash)
      ) {
        let x = BigInt("0x" + item.imageHash) ^ BigInt("0x" + e.imageHash),
          distance = 0;
        while (x) {
          distance++;
          x &= x - BigInt(1);
        }
        if (distance <= 6) reasons.push("تشابه بصري تقريبي — ليس إثبات تطابق");
      }
      if (name.length > 5 && name === normalize(e.name))
        reasons.push("اسم مشابه");
      if (!reasons.length) return [];
      const variant =
        !!item.size &&
        !!item.color &&
        normalize(item.size) === normalize(e.size) &&
        normalize(item.color) === normalize(e.color);
      return [{ entry: e, reasons, variant, reviewRequired: true as const }];
    })
    .sort((a, b) => b.reasons.length - a.reasons.length)
    .slice(0, 8);
}
export function settingsOf(state: State): IntelligenceSettings {
  return state.intelligence || { version: 0, policies: {}, library: {} };
}
export function effectivePolicy(
  state: State,
  customerId: string,
  productKey: string,
) {
  const policies = settingsOf(state).policies;
  const scope = policies["product:" + productKey]
    ? "product:" + productKey
    : policies["customer:" + customerId]
      ? "customer:" + customerId
      : "global";
  return { policy: policies[scope], scope };
}
export function libraryOf(state: State): LibraryEntry[] {
  const result = new Map(Object.entries(settingsOf(state).library));
  for (const o of state.data.orders.filter((o) => o.status !== "cancelled"))
    o.items?.forEach((item, index) => {
      const flow = state.flows[o.id],
        line = flow?.lines[index];
      const meta =
        (line && flow.products?.[line.lineId]) ||
        variantFromDetails(item.details || "");
      const key = "order:" + o.id + ":" + index;
      result.set(key, { ...meta, key, name: item.name, at: o.createdAt });
    });
  return [...result.values()];
}
export async function intelligenceHttp(
  request: Request,
  segments: string[],
  actor: Profile,
) {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  const path = segments.join("/");
  if (path === "settings" && request.method === "GET") {
    const s = await readState();
    return reply({
      ...settingsOf(s),
      library: undefined,
      customers: s.data.customers.map((c) => ({ id: c.id, name: c.name })),
    });
  }
  if (path === "library" && request.method === "GET") {
    const q = new URL(request.url).searchParams,
      query = normalize(q.get("q") || ""),
      offset = Math.max(0, Number(q.get("offset")) || 0);
    const entries = libraryOf(await readState()).filter((e) =>
      normalize(`${e.name} ${e.sku} ${e.size} ${e.color} ${e.url}`).includes(
        query,
      ),
    );
    return reply({
      count: entries.length,
      entries: entries.slice(offset, offset + 24),
      next: offset + 24 < entries.length ? offset + 24 : null,
    });
  }
  if (path === "settings" && request.method === "POST") {
    const p = await body(request),
      scope = text(p.scope, 300),
      policy = p.remove === true ? null : validatePricingPolicy(p.policy);
    if (scope !== "global" && !/^(customer|product):.{1,250}$/.test(scope))
      throw Error("INVALID_POLICY_SCOPE");
    return reply(
      await transact(
        actor,
        text(p.operationId, 100),
        p,
        "intelligence.policy",
        scope,
        (s) => {
          const settings = settingsOf(s);
          if (settings.version !== p.version) throw Error("REVISION_CONFLICT");
          if (
            scope.startsWith("customer:") &&
            !s.data.customers.some((c) => c.id === scope.slice(9))
          )
            throw Error("CUSTOMER_NOT_FOUND");
          if (policy) settings.policies[scope] = policy;
          else delete settings.policies[scope];
          settings.version++;
          s.intelligence = settings;
          return { confirmed: true, version: settings.version };
        },
      ),
    );
  }
  if (path === "analyze" && request.method === "POST") {
    const p = await body(request),
      requestId = text(p.requestId, 100),
      itemId = text(p.itemId, 100),
      db = await operationsDb();
    // Validate identity/idempotency key before expensive supplier or image work.
    if (!/^[\w-]{8,100}$/.test(text(p.operationId, 100)))
      throw Error("INVALID_OPERATION");
    const operationId = text(p.operationId, 100);
    const previousCommand = (
      await db.query<{
        actor: string;
        fingerprint: string;
        result: Record<string, unknown>;
      }>("select actor,fingerprint,result from commands where key=$1", [
        operationId,
      ])
    ).rows[0];
    if (previousCommand) {
      if (
        previousCommand.actor !== actor.id ||
        previousCommand.fingerprint !== hash(JSON.stringify(p))
      )
        throw Error("OPERATION_REUSED");
      if (typeof previousCommand.result.analyzedAt === "string")
        return reply(previousCommand.result);
    }
    return supplierAnalysisBudget.run(actor.id, async () => {
      if (operationsContext()) {
        const { rateLimit } = await import("../server");
        try {
          await rateLimit(request, "supplier-analysis", 12, 60, actor.id);
        } catch (error) {
          if ((error as { status?: number }).status === 429)
            throw Error("RESOURCE_BUSY");
          throw Error("RESOURCE_GATE_UNAVAILABLE");
        }
      }
      const r = await db.query<{
        body: Partial<ProductAttributes> & { url?: string; uploadId?: string };
        customer_id: string;
        fingerprint?: string;
        image_hash?: string;
        thumbnail?: Uint8Array;
      }>(
        "select i.body,r.customer_id,u.fingerprint,u.image_hash,u.thumbnail from intake_items i join intake_requests r on r.id=i.request_id left join intake_uploads u on u.request_id=i.request_id and u.id=i.body->>'uploadId' where i.request_id=$1 and i.id=$2",
        [requestId, itemId],
      );
      const row = r.rows[0];
      if (!row) throw Error("ITEM_NOT_FOUND");
      delete (row.body as { cartUrl?: string }).cartUrl;
      let observation: LinkObservation | undefined;
      if (p.fetchLink === true && row.body.url) {
        try {
          observation = await observePublicLink(row.body.url);
        } catch {
          observation = {
            url: row.body.url,
            at: new Date().toISOString(),
            warning:
              "التحليل الآلي مخصص لروابط SHEIN العامة؛ نستخدم البيانات المرجعية والصورة للروابط الأخرى دون جلبها.",
          };
        }
      }
      // Customer-entered fields are never silently replaced by fetched data or old library prices.
      const product = mergeObservedProduct(row.body, observation);
      let imageWarning = "",
        imageUrl = "";
      if (operationsContext() && observation?.imageUrl && !row.body.uploadId) {
        try {
          const { connection } = await (
            await import("../telegram-settings")
          ).readTelegramSettings();
          if (!connection) throw Error("TELEGRAM_REQUIRED");
          const archived = await (
            await import("./link-image")
          ).archiveLinkImage(
            db,
            requestId,
            itemId,
            observation.imageUrl,
            connection,
          );
          row.image_hash = archived.imageHash;
          imageUrl = `/api/operations/intake/admin/media/${requestId}/${archived.uploadId}`;
        } catch {
          imageWarning =
            "استُخرج مرجع الصورة، لكن لم يتأكد أرشيف Telegram؛ لا نعرض صورة خارجية باعتبارها محفوظة. أرفقي الصورة أو أعيدي التحليل لاحقًا.";
        }
      }
      const key = requestId + ":" + itemId;
      const entry: LibraryEntry = {
        ...product,
        url: observation?.url || product.url,
        category: observation?.category,
        extraction: undefined,
        key,
        sha256: row.fingerprint,
        imageHash:
          row.image_hash ||
          (row.thumbnail
            ? await perceptualImageHash(row.thumbnail)
            : undefined),
        at: new Date().toISOString(),
      };
      const s = await readState(),
        settings = settingsOf(s),
        previous = settings.library[key];
      if (!entry.imageHash) entry.imageHash = previous?.imageHash;
      const matches = libraryMatches(entry, libraryOf(s));
      const productKey =
        canonicalProduct(observation?.url || product.url) || product.sku || "";
      const effective = effectivePolicy(s, row.customer_id, productKey);
      let proposal: ReturnType<typeof suggestSale> | undefined,
        missing = "";
      try {
        if (!effective.policy) missing = "اضبطي سياسة التسعير العامة أولًا.";
        else if (!product.referencePrice || !product.referenceCurrency)
          missing =
            "السعر المرجعي أو عملته ناقصان؛ لا نخمنهما من سعر طلب قديم.";
        else
          proposal = suggestSale(
            effective.policy,
            product.referencePrice,
            product.referenceCurrency,
          );
      } catch (e) {
        missing = (e as Error).message;
      }
      const analysis = {
        product,
        imageUrl,
        imageWarning,
        observation,
        matches,
        proposal,
        missing,
        policyScope: effective.scope,
        productKey,
        analyzedAt: entry.at,
        warning:
          "اقتراح للمراجعة فقط؛ المطابقة لا تدمج المنتجات ولا تغيّر خيارات العميلة أو تعتمد فاتورة.",
      };
      // Keep full metadata result under the original command key so a retry
      // returns the same evidence and never repeats an external archive send.
      const saved = await transact(
        actor,
        operationId,
        p,
        "intelligence.analyze",
        key,
        (state) => {
          const current = settingsOf(state);
          current.library[key] = entry;
          state.intelligence = current;
          return analysis;
        },
      );
      return reply("analyzedAt" in saved ? saved : analysis);
    });
  }
  throw Error("NOT_FOUND");
}
