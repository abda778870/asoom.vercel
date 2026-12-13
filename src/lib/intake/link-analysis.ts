/** Public SHEIN metadata only. No login, browser impersonation, cookies or anti-bot bypass. */
import { productIdentity } from "./product";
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
  const products: Record<string, unknown>[] = [];
  function visit(v: unknown, depth = 0) {
    if (!v || typeof v !== "object" || depth > 8) return;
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
    if (meta["og:type"]?.toLowerCase().includes("product")) {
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
  const imageValue = Array.isArray(p.image) ? p.image[0] : p.image;
  const image =
    imageValue && typeof imageValue === "object"
      ? (imageValue as Record<string, unknown>).url
      : imageValue;
  if (typeof image === "string") {
    try {
      const u = new URL(image);
      result.imageUrl = allowedProductImageUrl(u.href).href;
    } catch {}
  }
  const offers = Array.isArray(p.offers)
    ? p.offers
    : p.offers
      ? [p.offers]
      : [];
  const prices = offers
    .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
    .map((o) => ({
      amount: String(o.price ?? ""),
      currency: String(o.priceCurrency ?? "").toUpperCase(),
    }))
    .filter(
      (o) =>
        /^\d{1,10}(?:\.\d{1,2})?$/.test(o.amount) &&
        Number(o.amount) > 0 &&
        ["SAR", "USD", "YER", "AED", "EUR", "GBP"].includes(o.currency),
    );
  const unique = [
    ...new Map(prices.map((p) => [p.currency + ":" + p.amount, p])).values(),
  ];
  if (unique.length === 1) {
    result.referencePrice = unique[0].amount;
    result.referenceCurrency = unique[0].currency;
    result.evidence = "Public JSON-LD Product.offers";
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
      const reader = response.body?.getReader();
      if (!reader) break;
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const r = await reader.read();
          if (r.done) break;
          size += r.value.length;
          if (size > 1024 * 1024) {
            await reader.cancel();
            throw Error("PUBLIC_PAGE_LIMIT");
          }
          chunks.push(r.value);
        }
      } finally {
        reader.releaseLock();
      }
      return parsePublicProduct(
        Buffer.concat(chunks).toString("utf8"),
        url.href,
        started,
      );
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
    const reader = r.body?.getReader();
    if (!reader) throw Error("PRODUCT_IMAGE_UNAVAILABLE");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > limit) {
          await reader.cancel();
          throw Error("PRODUCT_IMAGE_LIMIT");
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    if (!size) throw Error("PRODUCT_IMAGE_UNAVAILABLE");
    return Buffer.concat(chunks);
  }
  throw Error("PRODUCT_IMAGE_REDIRECT_LIMIT");
}
