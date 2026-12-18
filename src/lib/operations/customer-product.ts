import { observePublicLink, fetchProductImage } from "../intake/link-analysis";
import { decodeRasterPreview } from "../server/raster-image";
import { suggestSale, type PricingPolicy } from "../intake/smart-pricing";

export async function supplierCard(
  url: string,
  actor: string,
  transport: typeof fetch = fetch,
) {
  const { name, sku, referencePrice, referenceCurrency, imageUrl } =
    await observePublicLink(url, transport);
  let jpeg: string | undefined;
  if (imageUrl) {
    try {
      const bytes = await fetchProductImage(imageUrl, transport);
      const { thumbnail } = await decodeRasterPreview(bytes, actor, {
        width: 1000,
        height: 1000,
      });
      jpeg = thumbnail.toString("base64");
    } catch {
      /* Keep valid metadata when the image is unavailable. */
    }
  }
  return { name, sku, referencePrice, referenceCurrency, jpeg };
}

export function customerQuote(
  policy: PricingPolicy | null,
  amount: string,
  currency: string,
) {
  if (!policy || !amount || !currency) return null;
  try {
    const { unitPrice, currency: saleCurrency } = suggestSale(
      policy,
      amount,
      currency,
    );
    return { unitPrice, currency: saleCurrency };
  } catch {
    return null;
  }
}
