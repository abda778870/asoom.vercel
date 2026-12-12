import { createHash } from "node:crypto";
import {
  assertOrderLines,
  assertUuid,
  createOrderLine,
  UUID_V4,
  type ImageReference,
  type Json,
  type OrderLine,
} from "./order-line";

export const MAPPER_VERSION = "p01-1";
export const MAX_FIXTURE_BYTES = 1024 * 1024;
export type ImportMap = {
  orderId: string;
  ownerId: string;
  sourceHash: string;
  mapperVersion: typeof MAPPER_VERSION;
  lineIds: string[];
};
export type Preview = {
  status: "ready" | "review" | "stale";
  sourceOfTruth: "legacy-json";
  financialEffect: "none";
  sourceSnapshot: Json;
  sourceHash: string | null;
  mapping: ImportMap | null;
  lines: OrderLine[];
  orderImages: ImageReference[];
  warnings: { code: string; path: string }[];
  comparison: {
    sourceLineCount: number;
    previewLineCount: number;
    quantity: number | null;
    allocatedManualTotal: false;
  };
};
function isObject(value: unknown): value is Record<string, Json> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
/** JSON only: reject unsupported values instead of silently dropping them in a hash. */
export function canonicalJson(value: unknown, depth = 0): string {
  if (depth > 32) throw new Error("Fixture nesting limit");
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value))
    return JSON.stringify(value);
  if (Array.isArray(value))
    return (
      "[" +
      Array.from(value, (v) => canonicalJson(v, depth + 1)).join(",") +
      "]"
    );
  if (
    isObject(value) &&
    (Object.getPrototypeOf(value) === Object.prototype ||
      Object.getPrototypeOf(value) === null)
  ) {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map(
          (k) => JSON.stringify(k) + ":" + canonicalJson(value[k], depth + 1),
        )
        .join(",") +
      "}"
    );
  }
  throw new Error("Fixture must contain JSON values only");
}
function images(row: Record<string, Json>): ImageReference[] {
  return (["image", "imageUrl"] as const).flatMap((key) => {
    const value = row[key];
    if (value == null || value === "") return [];
    if (typeof value !== "string" || value.length > 20000)
      throw new Error("Invalid image reference");
    return [
      {
        reference: value,
        role: "customer-submitted" as const,
        fidelity: "unknown" as const,
        source:
          key === "image"
            ? ("legacy-image" as const)
            : ("legacy-imageUrl" as const),
      },
    ];
  });
}
/** Pure fixture preview: map persistence is explicitly the caller's local responsibility. */
export function previewLegacyOrder(
  source: unknown,
  savedMap: ImportMap | null = null,
  uuid?: () => string,
): Preview {
  const result: Preview = {
    status: "review",
    sourceOfTruth: "legacy-json",
    financialEffect: "none",
    sourceSnapshot: null,
    sourceHash: null,
    mapping: null,
    lines: [],
    orderImages: [],
    warnings: [],
    comparison: {
      sourceLineCount: 0,
      previewLineCount: 0,
      quantity: null,
      allocatedManualTotal: false,
    },
  };
  const warn = (code: string, path: string) =>
    result.warnings.push({ code, path });
  let text: string;
  try {
    text = canonicalJson(source);
    if (Buffer.byteLength(text) > MAX_FIXTURE_BYTES)
      throw new Error("Fixture too large");
    result.sourceSnapshot = JSON.parse(text) as Json;
    result.sourceHash = createHash("sha256").update(text).digest("hex");
  } catch {
    warn("INVALID_OR_OVERSIZE_JSON", "$");
    return result;
  }
  if (!isObject(result.sourceSnapshot)) {
    warn("INVALID_ORDER", "$");
    return result;
  }
  const order = result.sourceSnapshot;
  try {
    assertUuid(order.id);
    assertUuid(order.customerId);
  } catch {
    warn("INVALID_OWNERSHIP", "id/customerId");
    return result;
  }
  const orderId = order.id as string,
    ownerId = order.customerId as string;
  // Any relevant source change (including reordering or an unknown field) requires review.
  if (
    savedMap &&
    (savedMap.orderId !== orderId ||
      savedMap.ownerId !== ownerId ||
      savedMap.sourceHash !== result.sourceHash ||
      savedMap.mapperVersion !== MAPPER_VERSION)
  ) {
    result.status = "stale";
    warn("STALE_IMPORT_MAP", "mapping");
    return result;
  }
  for (const key of ["total", "cost"] as const) {
    const value = order[key];
    if (
      value != null &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value >= 1e11)
    ) {
      warn("INVALID_ORDER_MONEY", key);
      return result;
    }
  }
  if (
    order.quantity != null &&
    (typeof order.quantity !== "number" ||
      !Number.isSafeInteger(order.quantity) ||
      order.quantity < 1)
  ) {
    warn("INVALID_ORDER_QUANTITY", "quantity");
    return result;
  }
  let rows: Record<string, Json>[];
  if (
    order.items == null ||
    (Array.isArray(order.items) && order.items.length === 0)
  ) {
    const row: Record<string, Json> = {};
    if (Object.hasOwn(order, "product")) row.name = order.product;
    for (const key of [
      "details",
      "quantity",
      "size",
      "color",
      "sku",
      "currency",
    ] as const)
      if (Object.hasOwn(order, key)) row[key] = order[key];
    // Order total/cost and its general image are NOT per-unit prices/costs/images.
    rows = [row];
    warn("NO_ITEMS_ORDER_ENVELOPE", "items");
  } else if (Array.isArray(order.items) && order.items.every(isObject))
    rows = order.items;
  else {
    warn("INVALID_ITEMS", "items");
    return result;
  }
  result.comparison.sourceLineCount = rows.length;
  if (rows.length > 100) {
    warn("ISOLATED_LINE_LIMIT", "items");
    return result;
  }
  if (order.pricingMode === "manual")
    warn("MANUAL_TOTAL_NOT_ALLOCATED", "total");
  if (
    savedMap &&
    (!Array.isArray(savedMap.lineIds) ||
      savedMap.lineIds.length !== rows.length ||
      savedMap.lineIds.some(
        (id) => typeof id !== "string" || !UUID_V4.test(id),
      ) ||
      new Set(savedMap.lineIds.map((id) => id.toLowerCase())).size !==
        rows.length)
  ) {
    warn("INVALID_IMPORT_MAP", "mapping");
    return result;
  }
  try {
    result.orderImages = images(order);
    const lines = rows.map((row, index) => {
      const data: Omit<OrderLine, "id"> = {
        orderId,
        ownerId,
        images: images(row),
        source: "legacy-preview",
        revision: 1,
      };
      for (const key of [
        "name",
        "details",
        "size",
        "color",
        "sku",
        "quantity",
        "unitPrice",
        "cost",
        "currency",
      ] as const) {
        if (Object.hasOwn(row, key)) Object.assign(data, { [key]: row[key] });
      }
      if (!Object.hasOwn(row, "currency") && Object.hasOwn(order, "currency"))
        Object.assign(data, { currency: order.currency });
      if (row.quantity == null)
        warn("UNKNOWN_QUANTITY", `items[${index}].quantity`);
      if (row.name == null) warn("UNKNOWN_NAME", `items[${index}].name`);
      return savedMap
        ? { ...data, id: savedMap.lineIds[index] }
        : createOrderLine(data, uuid);
    });
    assertOrderLines(lines);
    result.lines = lines;
    result.mapping = {
      orderId,
      ownerId,
      sourceHash: result.sourceHash!,
      mapperVersion: MAPPER_VERSION,
      lineIds: lines.map((line) => line.id),
    };
    result.status = "ready";
    result.comparison.previewLineCount = lines.length;
    result.comparison.quantity = lines.every((line) => line.quantity != null)
      ? lines.reduce((sum, line) => sum + line.quantity!, 0)
      : null;
    if (
      order.quantity != null &&
      result.comparison.quantity != null &&
      order.quantity !== result.comparison.quantity
    ) {
      warn("ORDER_QUANTITY_MISMATCH", "quantity/items");
      result.status = "review";
      result.mapping = null;
    }
  } catch {
    result.lines = [];
    result.mapping = null;
    warn("INVALID_LINE_DATA_OR_IDENTITY", "items");
  }
  return result;
}
