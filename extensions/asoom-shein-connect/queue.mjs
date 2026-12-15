/** No network, cookies, provider DOM or financial side effects. Shared with regression tests. */
export const STATES = [
  "pending",
  "reviewed",
  "price-changed",
  "out-of-stock",
  "uncertain",
];
const fail = () => {
  throw Error(
    "ملف غير صالح أو يحتوي حقولاً غير مسموحة. نزّلي قائمة جديدة من ASOOM.",
  );
};
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const keys = (v, allowed) =>
  object(v) &&
  Object.keys(v).length === allowed.length &&
  Object.keys(v).every((k) => allowed.includes(k));
export function validatePlan(plan) {
  if (
    !keys(plan, ["format", "mode", "planId", "generatedAt", "items"]) ||
    plan.format !== "asoom-shein-connect-1" ||
    plan.mode !== "assisted-only" ||
    typeof plan.planId !== "string" ||
    !/^[a-f0-9]{64}$/.test(plan.planId) ||
    typeof plan.generatedAt !== "string" ||
    !Number.isFinite(Date.parse(plan.generatedAt)) ||
    !Array.isArray(plan.items) ||
    plan.items.length > 1000
  )
    fail();
  const ids = new Set(),
    lines = new Set();
  for (const row of plan.items) {
    if (
      !keys(row, [
        "id",
        "orderId",
        "orderNumber",
        "lineId",
        "title",
        "size",
        "color",
        "sku",
        "currency",
        "quantity",
        "url",
      ])
    )
      fail();
    if (
      ![
        "id",
        "orderId",
        "lineId",
        "title",
        "size",
        "color",
        "sku",
        "currency",
        "url",
      ].every(
        (k) =>
          typeof row[k] === "string" &&
          row[k].length <= 1000 &&
          !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(row[k]),
      )
    )
      fail();
    if (
      !/^[a-f0-9]{64}$/.test(row.id) ||
      !row.orderId ||
      !row.lineId ||
      !row.title ||
      !["SAR", "USD", "YER"].includes(row.currency) ||
      !Number.isSafeInteger(row.orderNumber) ||
      row.orderNumber < 1 ||
      !Number.isSafeInteger(row.quantity) ||
      row.quantity < 1 ||
      row.quantity > 10000
    )
      fail();
    const line = JSON.stringify([row.orderId, row.lineId]);
    if (ids.has(row.id) || lines.has(line)) fail();
    ids.add(row.id);
    lines.add(line);
    if (row.url) {
      let u;
      try {
        u = new URL(row.url);
      } catch {
        fail();
      }
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        u.port ||
        u.search ||
        u.hash ||
        !/(^|\.)shein\.com$/i.test(u.hostname) ||
        !/^\/item-p-\d{1,30}\.html$/.test(u.pathname)
      )
        fail();
    }
  }
  return plan;
}
export function loadProgress(plan, raw) {
  let prior;
  try {
    prior = JSON.parse(raw || "{}");
  } catch {
    prior = {};
  }
  const saved = Object.create(null);
  for (const item of plan.items) {
    const value = object(prior) ? prior[item.id] : undefined;
    // Unknown state is uncertainty, never success. Keep only the current exported items.
    saved[item.id] = STATES.includes(value) ? value : "pending";
  }
  return saved;
}
export function setProgress(progress, id, status) {
  if (!Object.hasOwn(progress, id) || !STATES.includes(status))
    throw Error("حالة مراجعة غير صالحة");
  return { ...progress, [id]: status };
}
export function reviewSummary(plan, progress) {
  const counts = Object.fromEntries(STATES.map((s) => [s, 0]));
  for (const item of plan.items)
    counts[
      STATES.includes(progress[item.id]) ? progress[item.id] : "pending"
    ]++;
  return counts;
}
