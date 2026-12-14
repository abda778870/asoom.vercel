/** Public SHEIN metadata only. No login, browser impersonation, cookies or anti-bot bypass. */
import { productIdentity } from "./product";
import { readBoundedResponse } from "../server/bounded-response";
export type LinkObservation = {
  url: string;
  at: string;
  name?: string;
  sku?: string;
  imageUrl?: string;
  category?: string;
  referencePrice?: string;
  referenceCurrency?: string;
  evidence?: string;
  warning: string;
};
export function allowedSheinUrl(value: string) {
  if (value.length > 4096) throw Error("SUPPLIER_URL_LIMIT");
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443") ||
    !(u.hostname === "shein.com" || u.hostname.endsWith(".shein.com"))
  )
    throw Error("PUBLIC_SHEIN_LINK_REQUIRED");
  u.hash = "";
  return u;
}
export function parsePublicProduct(
  html: string,
  url: string,
  at = new Date().toISOString(),
): LinkObservation {
  const result: LinkObservation = {
    url,
    at,
    sku: productIdentity(url)?.productId,
    warning:
      "لم تتوفر بيانات عامة مؤكدة؛ أرفقي صورة أو أدخلي السعر المرجعي. لا نتجاوز حظر الموقع.",
  };
  if (Buffer.byteLength(html, "utf8") > 1024 * 1024) return result;
  let evidenceSource = "Public JSON-LD Product.offers";
  const products: Record<string, unknown>[] = [];
  let nodes = 0;
  function visit(v: unknown, depth = 0) {
    if (!v || typeof v !== "object" || depth > 8 || ++nodes > 2000) return;
    if (Array.isArray(v)) {
      for (const item of v.slice(0, 100)) visit(item, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    if (
      o["@type"] === "Product" ||
      (Array.isArray(o["@type"]) && o["@type"].includes("Product"))
    )
      products.push(o);
    if (o["@graph"]) visit(o["@graph"], depth + 1);
    if (o.mainEntity) visit(o.mainEntity, depth + 1);
  }
  for (const m of html.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    try {
      visit(JSON.parse(m[1]));
    } catch {
      /* Invalid structured data is not evidence. */
    }
  }
  if (products.length === 0 && result.sku) {
    const meta: Record<string, string> = {};
    const decode = (v: string) =>
      v.replace(
        /&(?:amp|quot|apos|lt|gt|#39|#34);/g,
        (m) =>
          ({
            "&amp;": "&",
            "&quot;": '"',
            "&apos;": "'",
            "&lt;": "<",
            "&gt;": ">",
            "&#39;": "'",
            "&#34;": '"',
          })[m] || m,
      );
    for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
      const attrs: Record<string, string> = {};
      for (const a of tag[0].matchAll(
        /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
      ))
        attrs[a[1].toLowerCase()] = decode(a[2] ?? a[3]);
      const key = (attrs.property || attrs.name || "").toLowerCase();
      if (key && attrs.content) meta[key] = attrs.content;
    }
    if (
      meta["og:type"]?.toLowerCase() === "product" ||
      meta["og:type"]?.toLowerCase() === "og:product"
    ) {
      evidenceSource = "Public Open Graph product:price";
      products.push({
        "@type": "Product",
        name: meta["og:title"],
        sku: meta["product:retailer_item_id"],
        category: meta["product:category"],
        image: meta["og:image"],
        offers: meta["product:price:amount"]
          ? {
              price: meta["product:price:amount"],
              priceCurrency: meta["product:price:currency"],
            }
          : undefined,
      });
    }
  }
  // Multi-product/category pages are ambiguous; do not guess which product belongs to the link.
  if (products.length !== 1) return result;
  const p = products[0];
  if (typeof p.name === "string")
    result.name = p.name.replace(/<[^>]*>/g, "").slice(0, 160);
  if (typeof p.sku === "string" && p.sku.length <= 100) result.sku = p.sku;
  if (typeof p.category === "string")
    result.category = p.category.replace(/<[^>]*>/g, "").slice(0, 160);
  const images = Array.isArray(p.image) ? p.image : [p.image];
  for (const value of images.slice(0, 20)) {
    const image =
      value && typeof value === "object"
        ? (value as Record<string, unknown>).url
        : value;
    if (typeof image !== "string") continue;
    try {
      result.imageUrl = allowedProductImageUrl(new URL(image, url).href).href;
      break;
    } catch {
      /* Only an allowed HTTPS supplier image is evidence. */
    }
  }
  const offers = Array.isArray(p.offers)
    ? p.offers
    : p.offers
      ? [p.offers]
      : [];
  const prices = offers
    .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
    .map((o) => {
      // UnitPriceSpecification is public structured data, not a computed range,
      // coupon, installment, membership price or hidden supplier endpoint.
      const specs = Array.isArray(o.priceSpecification)
        ? o.priceSpecification
        : [o.priceSpecification];
      const spec =
        specs.length === 1 && specs[0] && typeof specs[0] === "object"
          ? (specs[0] as Record<string, unknown>)
          : undefined;
      const simpleSpec =
        spec &&
        spec["@type"] === "UnitPriceSpecification" &&
        !spec.priceType &&
        !spec.validForMemberTier &&
        !spec.billingDuration &&
        !spec.referenceQuantity;
      return {
        amount: String(o.price ?? (simpleSpec ? spec.price : "") ?? "").trim(),
        currency: String(
          o.priceCurrency ?? (simpleSpec ? spec.priceCurrency : "") ?? "",
        )
          .trim()
          .toUpperCase(),
      };
    })
    .filter(
      (o) =>
        /^\d{1,10}(?:\.\d{1,2})?$/.test(o.amount) &&
        Number(o.amount) > 0 &&
        ["SAR", "USD", "YER", "AED", "EUR", "GBP"].includes(o.currency),
    );
  const unique = [
    ...new Map(
      prices.map((p) => [
        p.currency +
          ":" +
          BigInt(p.amount.split(".")[0]) +
          "." +
          (p.amount.split(".")[1] || "").padEnd(2, "0"),
        p,
      ]),
    ).values(),
  ];
  if (unique.length === 1 && prices.length === offers.length) {
    result.referencePrice = unique[0].amount;
    result.referenceCurrency = unique[0].currency;
    result.evidence = evidenceSource;
    result.warning =
      "سعر عام مرجعي رُصد الآن؛ قد يختلف حسب المنطقة والحساب. ليس سعر شراء نهائيًا أو فاتورة معتمدة.";
  } else
    result.warning =
      "استُخرجت بيانات المنتج؛ السعر مفقود أو متعدد. راجعي الصورة والسعر يدويًا.";
  return result;
}
export async function observePublicLink(
  value: string,
  transport: typeof fetch = fetch,
): Promise<LinkObservation> {
  const started = new Date().toISOString();
  let url = allowedSheinUrl(value);
  const signal = AbortSignal.timeout(8000);
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      const response = await transport(url, {
        redirect: "manual",
        signal,
        headers: { Accept: "text/html,application/xhtml+xml" },
        cache: "no-store",
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        url = allowedSheinUrl(
          new URL(response.headers.get("location") || "", url).href,
        );
        continue;
      }
      if (
        !response.ok ||
        !response.headers.get("content-type")?.includes("text/html")
      ) {
        await response.body?.cancel();
        break;
      }
      const bytes = await readBoundedResponse(response, 1024 * 1024, 8000);
      return parsePublicProduct(bytes.toString("utf8"), url.href, started);
    }
  } catch {
    /* Explicit honest fallback, never synthesize an extracted price. */
  }
  return {
    url: url.href,
    at: started,
    sku: productIdentity(value)?.productId,
    warning:
      "تعذر جلب بيانات SHEIN العامة أو حُجب الوصول. استخدمي الصورة وOCR أو أدخلي البيانات الناقصة؛ لم نتجاوز الحماية.",
  };
}

/** Only known public supplier CDN domains; no arbitrary URLs, credentials, SVG or internal-address proxy. */
export function allowedProductImageUrl(value: string) {
  if (value.length > 4096) throw Error("SUPPLIER_URL_LIMIT");
  const u = new URL(value);
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443") ||
    !["ltwebstatic.com", "sheincdn.com", "shein.com"].some(
      (h) => u.hostname === h || u.hostname.endsWith("." + h),
    )
  )
    throw Error("PUBLIC_PRODUCT_IMAGE_REQUIRED");
  u.hash = "";
  return u;
}
export async function fetchProductImage(
  value: string,
  transport: typeof fetch = fetch,
) {
  let url = allowedProductImageUrl(value);
  const signal = AbortSignal.timeout(8000),
    limit = 10 * 1024 * 1024;
  for (let i = 0; i < 3; i++) {
    const r = await transport(url, {
      redirect: "manual",
      signal,
      cache: "no-store",
      headers: { Accept: "image/jpeg,image/png,image/webp" },
    });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      await r.body?.cancel();
      url = allowedProductImageUrl(
        new URL(r.headers.get("location") || "", url).href,
      );
      continue;
    }
    if (
      !r.ok ||
      !/^image\/(jpeg|png|webp)(?:;|$)/i.test(
        r.headers.get("content-type") || "",
      ) ||
      Number(r.headers.get("content-length")) > limit
    ) {
      await r.body?.cancel();
      throw Error("PRODUCT_IMAGE_UNAVAILABLE");
    }
    const bytes = await readBoundedResponse(r, limit, 8000);
    if (!bytes.length) throw Error("PRODUCT_IMAGE_UNAVAILABLE");
    return bytes;
  }
  throw Error("PRODUCT_IMAGE_REDIRECT_LIMIT");
}
