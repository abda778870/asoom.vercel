import { productIdentity } from "./product";
/** Compatibility with original details-only JSON. Ambiguous/repeated tags are never matched. */
export function variantFromDetails(details: string) {
  const parts = details.split(" · ").map((s) => s.trim());
  const value = (label: string) => {
    const values = parts
      .filter((s) => s.startsWith(label + ":"))
      .map((s) => s.slice(label.length + 1).trim());
    return values.length === 1 ? values[0] : "";
  };
  const urls = parts
    .filter((s) => /^https?:\/\//i.test(s))
    .map(productIdentity)
    .filter(Boolean);
  return {
    size: value("المقاس"),
    color: value("اللون"),
    sku: value("كود المنتج"),
    url: value("الرابط") || (urls.length === 1 ? urls[0]!.url : ""),
  };
}
export function exactVariantKey(
  product: { sku?: string; url?: string; size?: string; color?: string },
  currency: string,
) {
  const identity = product.url ? productIdentity(product.url) : null;
  const id =
    identity?.supplier === "SHEIN" && identity.productId
      ? `SHEIN:${identity.productId}`
      : product.sku && identity
        ? `SKU:${new URL(identity.url).hostname}:${product.sku}`
        : "";
  if (!id || !product.size?.trim() || !product.color?.trim()) return null;
  // Preserve case and exact variant spelling: uncertain near matches remain separate.
  return JSON.stringify([
    id,
    product.size.trim(),
    product.color.trim(),
    currency,
  ]);
}
/** Explicit UI edit stored in the ORIGINAL details field; no legacy SQL migration or parallel variant ledger. */
export function editVariantDetail(
  details: string,
  field: "size" | "color" | "url",
  value: string,
) {
  const label = field === "size" ? "المقاس" : field === "color" ? "اللون" : "";
  const parts = details
    .split(" · ")
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) =>
      field === "url"
        ? !p.startsWith("الرابط:") && !productIdentity(p)
        : !p.startsWith(label + ":"),
    );
  if (value.trim())
    parts.unshift(
      field === "url" ? `الرابط: ${value.trim()}` : `${label}: ${value.trim()}`,
    );
  return parts.join(" · ").slice(0, 3000);
}
