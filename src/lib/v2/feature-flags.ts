/**
 * P13 — أعلام التشغيل والتمكين التدريجي (B21/B24/B25).
 *
 * القاعدة الحاكمة: كل ميزة V2 معطّلة افتراضياً، وتُفعَّل فقط إذا:
 *   1) كانت البيئة غير إنتاجية، أو
 *   2) وُجدت بوابة الإنتاج المناسبة (G-PROD / G-LIVE) مفتوحة صراحةً.
 *
 * لا توجد قيمة افتراضية تفتح ميزة مالية أو خارجية.
 */
import { MoneyError } from "./exact-money";

export type Gate = "G-PROD" | "G-LIVE" | "G-SUPPLIER";

export type FeatureKey =
  | "v2.invoice"
  | "v2.purchase"
  | "v2.assistant"
  | "v2.settlement"
  | "v2.delivery"
  | "v2.portal"
  | "v2.messaging"
  | "v2.supplier-live";

/** لكل ميزة البوابة التي تفتحها. */
export const FEATURE_GATES: Record<FeatureKey, Gate | null> = {
  "v2.invoice": "G-PROD",
  "v2.purchase": "G-PROD",
  "v2.assistant": null, // داخلية فقط، لا تفتح إنتاجاً
  "v2.settlement": "G-PROD",
  "v2.delivery": "G-PROD",
  "v2.portal": "G-LIVE",
  "v2.messaging": "G-LIVE",
  "v2.supplier-live": "G-SUPPLIER",
};

export type Environment = "development" | "test" | "preview" | "production";

export type FlagContext = {
  environment: Environment;
  /** البوابات المفتوحة صراحةً. */
  openGates: readonly Gate[];
  /** تجاوزات صريحة (للتجريب المحدود المأذون). */
  overrides?: Partial<Record<FeatureKey, boolean>>;
};

/**
 * هل الميزة مفعّلة؟ في الإنتاج تحتاج بوابتها (أو تجاوزاً صريحاً يفتحها).
 * الأمان الافتراضي: معطّلة.
 */
export function isFeatureEnabled(key: FeatureKey, ctx: FlagContext): boolean {
  if (ctx.overrides?.[key] === true) {
    // حتى التجاوز لا يفتح مزوداً حياً بلا بوابة.
    if (key === "v2.supplier-live" && !ctx.openGates.includes("G-SUPPLIER"))
      return false;
    return true;
  }
  if (ctx.environment !== "production") {
    // خارج الإنتاج: الميزات المحلية متاحة عدا الاتصال الحي بمزود.
    if (key === "v2.supplier-live")
      return ctx.openGates.includes("G-SUPPLIER");
    if (key === "v2.portal" || key === "v2.messaging")
      return ctx.openGates.includes("G-LIVE");
    return true;
  }
  const gate = FEATURE_GATES[key];
  if (!gate) return false; // بلا بوابة ⇒ لا تفعيل في الإنتاج
  return ctx.openGates.includes(gate);
}

/**
 * يفرض على مستوى الواجهة/الـAPI ألا يعمل مسار محمي في الإنتاج بلا بوابته.
 */
export function assertFeatureAllowed(key: FeatureKey, ctx: FlagContext): true {
  if (!isFeatureEnabled(key, ctx)) {
    const gate = FEATURE_GATES[key];
    throw new MoneyError(
      gate ? `FEATURE_BLOCKED:${key}:${gate}` : `FEATURE_BLOCKED:${key}`,
    );
  }
  return true;
}

/**
 * وصف حالة كل الميزات — للتشخيص والوثائق.
 */
export function flagSnapshot(ctx: FlagContext): Record<FeatureKey, boolean> {
  const keys = Object.keys(FEATURE_GATES) as FeatureKey[];
  return keys.reduce(
    (acc, k) => {
      acc[k] = isFeatureEnabled(k, ctx);
      return acc;
    },
    {} as Record<FeatureKey, boolean>,
  );
}

/**
 * يضمن أن أي ميزة خارج النطاق المعتمد لا تُفعَّل أبداً.
 */
export const OUT_OF_SCOPE_FEATURES = [
  "v2.automatic-payment",
  "v2.automatic-whatsapp",
  "v2.browser-dom-injection",
  "v2.card-storage",
] as const;

export function refuseOutOfScope(key: string): true {
  if ((OUT_OF_SCOPE_FEATURES as readonly string[]).includes(key))
    throw new MoneyError(`OUT_OF_SCOPE:${key}`);
  return true;
}
