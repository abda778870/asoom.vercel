// A share is an opaque reference, never a product or permission to fetch it.
export function sharedCart(value: unknown) {
  if (typeof value !== "string" || value.length > 3000) return "";
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash)
      return "";
    const short =
      u.hostname === "onelink.shein.com" &&
      /^\/\d+\/[a-z0-9_-]+\/?$/i.test(u.pathname);
    const landing =
      u.hostname === "m.shein.com" &&
      /^\/(?:[a-z-]+\/)?cart\/share\/landing\/?$/i.test(u.pathname);
    const code = u.searchParams.get("shc");
    if (
      !(short || landing) ||
      u.searchParams.getAll("shc").length !== 1 ||
      !code ||
      !/^[-_a-z0-9]{4,256}$/i.test(code)
    )
      return "";
    return u.href;
  } catch {
    return "";
  }
}
export function cartKey(value: unknown) {
  const url = sharedCart(value);
  return url ? new URL(url).searchParams.get("shc")! : "";
}
export function cartLineKey(item: {
  cartUrl?: string;
  name?: string;
  size?: string;
  color?: string;
  url?: string;
  sku?: string;
}) {
  const key = cartKey(item.cartUrl);
  return key && item.name?.trim()
    ? JSON.stringify([
        key,
        ...[item.sku || item.url || item.name, item.size, item.color].map(
          (v) => v?.trim().normalize("NFKC").toLowerCase() || "",
        ),
      ])
    : "";
}
