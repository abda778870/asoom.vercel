/** P01 isolated contract. No application/runtime integration or financial effects. */
export type UUID = string;
export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };
export type ImageReference = {
  reference: string;
  role: "customer-submitted" | "customer-original" | "supplier" | "thumbnail";
  source: "legacy-image" | "legacy-imageUrl" | "fixture";
  fidelity?: "original" | "derivative" | "unknown";
};
export type OrderLine = {
  id: UUID;
  orderId: UUID;
  ownerId: UUID;
  productId?: UUID | null;
  variantId?: UUID | null;
  sku?: string | null;
  name?: string | null;
  details?: string | null;
  size?: string | null;
  color?: string | null;
  quantity?: number | null;
  unitPrice?: number | null;
  cost?: number | null;
  currency?: string | null;
  images: ImageReference[];
  source: "legacy-preview" | "v2-fixture";
  revision: number;
};
export const MAX_V2_FIXTURE_LINES = 100;
export const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const UUID_ANY =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function assertUuid(value: unknown): asserts value is UUID {
  if (typeof value !== "string" || !UUID_ANY.test(value))
    throw new Error("Invalid UUID");
}
export function assertOrderLine(line: OrderLine): void {
  assertUuid(line.id);
  assertUuid(line.orderId);
  assertUuid(line.ownerId);
  for (const key of ["productId", "variantId"] as const) {
    if (line[key] != null) assertUuid(line[key]);
  }
  for (const key of [
    "name",
    "details",
    "size",
    "color",
    "sku",
    "currency",
  ] as const) {
    const value = line[key];
    if (value != null && (typeof value !== "string" || value.length > 20000))
      throw new Error(`Invalid ${key}`);
  }
  if (
    line.quantity != null &&
    (!Number.isSafeInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > 10000)
  )
    throw new Error("Invalid quantity");
  for (const key of ["unitPrice", "cost"] as const) {
    const value = line[key];
    if (
      value != null &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value >= 1e11)
    )
      throw new Error(`Invalid ${key}`);
  }
  if (!Number.isSafeInteger(line.revision) || line.revision < 1)
    throw new Error("Invalid revision");
  if (!["legacy-preview", "v2-fixture"].includes(line.source))
    throw new Error("Invalid source");
  if (!Array.isArray(line.images) || line.images.length > 100)
    throw new Error("Invalid images");
  for (const image of line.images) {
    if (
      typeof image.reference !== "string" ||
      !image.reference ||
      image.reference.length > 20000 ||
      ![
        "customer-submitted",
        "customer-original",
        "supplier",
        "thumbnail",
      ].includes(image.role) ||
      !["legacy-image", "legacy-imageUrl", "fixture"].includes(image.source) ||
      (image.fidelity !== undefined &&
        !["original", "derivative", "unknown"].includes(image.fidelity)) ||
      (image.role === "customer-original" && image.fidelity !== "original")
    )
      throw new Error("Invalid image reference");
  }
}
export function createOrderLine(
  input: Omit<OrderLine, "id">,
  uuid = () => globalThis.crypto.randomUUID(),
): OrderLine {
  const id = uuid();
  if (!UUID_V4.test(id)) throw new Error("Expected a random UUID v4");
  const line = {
    ...input,
    id,
    images: input.images.map((image) => ({ ...image })),
  };
  assertOrderLine(line);
  return line;
}
/** Ordinary new-model edits cannot change identity or ownership. */
export function reviseOrderLine(
  line: OrderLine,
  patch: Partial<
    Pick<
      OrderLine,
      | "name"
      | "details"
      | "size"
      | "color"
      | "sku"
      | "quantity"
      | "unitPrice"
      | "cost"
      | "images"
    >
  >,
): OrderLine {
  const allowed = new Set([
    "name",
    "details",
    "size",
    "color",
    "sku",
    "quantity",
    "unitPrice",
    "cost",
    "images",
  ]);
  if (Object.keys(patch).some((key) => !allowed.has(key)))
    throw new Error("Identity/ownership changes are not edits");
  const result = { ...line, ...patch, revision: line.revision + 1 };
  assertOrderLine(result);
  return structuredClone(result);
}
export function assertOrderLines(lines: OrderLine[]): void {
  if (lines.length < 1 || lines.length > MAX_V2_FIXTURE_LINES)
    throw new Error("Expected 1–100 isolated lines");
  const ids = new Set<string>();
  for (const line of lines) {
    assertOrderLine(line);
    if (ids.has(line.id.toLowerCase()))
      throw new Error("Duplicate line identity");
    ids.add(line.id.toLowerCase());
    if (line.orderId !== lines[0].orderId || line.ownerId !== lines[0].ownerId)
      throw new Error("Mixed ownership");
  }
}
