export type PricingMode = "manual" | "per_item";
export type OrderItem = {
  image?: string;
  imageUrl?: string;
  name: string;
  details: string;
  quantity: number;
  unitPrice: number | null;
};
export type ItemDraft = {
  image?: string;
  imagePath?: string;
  imageUrl?: string;
  key: string;
  name: string;
  details: string;
  quantity: string;
  unitPrice: string;
};
export const MAX_ORDER_ITEMS = 50;
export function summarizeItems(items: OrderItem[]) {
  return `${items[0]?.name || ""}${items.length > 1 ? ` + ${items.length - 1} منتجات` : ""}`.slice(
    0,
    160,
  );
}
export function normalizeOrderItems(value: unknown, mode: PricingMode) {
  if (
    !["manual", "per_item"].includes(mode) ||
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > MAX_ORDER_ITEMS
  )
    throw new Error("أضيفي من منتج واحد إلى 50 منتجاً واختاري طريقة التسعير.");
  let quantity = 0,
    cents = 0;
  const items: OrderItem[] = value.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw new Error("بيانات منتج غير صالحة");
    const item = raw as Record<string, unknown>,
      name = typeof item.name === "string" ? item.name.trim() : "",
      details =
        item.details == null
          ? ""
          : typeof item.details === "string"
            ? item.details.trim()
            : null;
    if (
      !name ||
      name.length > 160 ||
      details === null ||
      details.length > 3000 ||
      typeof item.quantity !== "number" ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 10000
    )
      throw new Error(`راجعي اسم وكمية وتفاصيل المنتج ${index + 1}`);
    let unitPrice: number | null = null;
    if (mode === "per_item") {
      if (
        typeof item.unitPrice !== "number" ||
        !Number.isFinite(item.unitPrice) ||
        item.unitPrice < 0 ||
        item.unitPrice >= 100000000000 ||
        Math.abs(item.unitPrice * 100 - Math.round(item.unitPrice * 100)) >
          0.0001
      )
        throw new Error(
          `أدخلي سعر الوحدة للمنتج ${index + 1} (منزلتان عشريتان بحد أقصى)`,
        );
      unitPrice = item.unitPrice;
      cents += Math.round(unitPrice * 100) * item.quantity;
    }
    if (
      item.image != null &&
      (typeof item.image !== "string" ||
        !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/.test(item.image))
    )
      throw new Error(`مرجع صورة المنتج ${index + 1} غير صالح`);
    quantity += item.quantity;
    return {
      name,
      details,
      quantity: item.quantity,
      unitPrice,
      ...(item.image ? { image: item.image as string } : {}),
    };
  });
  if (
    quantity > 10000 ||
    !Number.isSafeInteger(cents) ||
    cents >= 10000000000000
  )
    throw new Error("إجمالي الكمية أو المبلغ يتجاوز حد الطلب");
  return {
    items,
    quantity,
    total: mode === "per_item" ? cents / 100 : null,
    product: summarizeItems(items),
  };
}
export function prepareItemDrafts(rows: ItemDraft[], mode: PricingMode) {
  return normalizeOrderItems(
    rows.map((row) => ({
      ...(row.imagePath ? { image: row.imagePath } : {}),
      name: row.name,
      details: row.details,
      quantity: row.quantity.trim() ? Number(row.quantity) : NaN,
      unitPrice: row.unitPrice.trim() ? Number(row.unitPrice) : null,
    })),
    mode,
  );
}
export function itemSearchText(order: {
  product: string;
  details: string;
  items?: OrderItem[] | null;
}) {
  return [
    order.product,
    order.details,
    ...(order.items || []).flatMap((item) => [item.name, item.details]),
  ].join(" ");
}
