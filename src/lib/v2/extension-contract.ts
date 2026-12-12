/**
 * P08 — عقد الربط بين الإضافة (extension) والخادم.
 *
 * لم يُنفَّذ أي كود داخل متصفح المزود. هذا الملف يعرّف فقط:
 *  - تسلسل الإقران (pairing) الذي يمنح جهازاً إذناً محدوداً ومؤقتاً.
 *  - حدود الحِمل المسموح (ما يُرسل وما لا يُرسل إطلاقاً).
 *
 * يُمنع إرسال: cookies، رؤوس مصادقة، DOM، لقطات شاشة، بيانات بطاقة.
 */
import { MoneyError } from "./exact-money";

export const PAIRING_PERMISSION_SCOPE = "purchase.extension.pair" as const;
export const PAIRING_TTL_SECONDS = 300;

/** الحقول المسموح نقلها فقط. */
export const EXTENSION_UPLOAD_FIELDS = [
  "sku",
  "title",
  "quantity",
  "unitPriceMinor",
  "currency",
  "supplierOrderRef",
] as const;

/** الحقول الممنوعة صراحة على قناة الإضافة. */
export const EXTENSION_FORBIDDEN_FIELDS = [
  "cookie",
  "cookies",
  "authorization",
  "set-cookie",
  "token",
  "session",
  "password",
  "cardNumber",
  "cvv",
  "dom",
  "html",
  "screenshot",
] as const;

export type PairingGrant = {
  deviceId: string;
  /** رمز الإقران نفسه لا يُخزَّن في العميل بعد الاستخدام. */
  grantId: string;
  issuedAt: number;
  expiresAt: number;
  scope: string;
};

/**
 * إنشاء منحة إقران صالحة لجهاز واحد، بصلاحية محدودة وزمن قصير.
 */
export function createPairingGrant(input: {
  deviceId: string;
  grantId: string;
  nowMs: number;
  scope: string;
}): PairingGrant {
  if (!input.deviceId || input.deviceId.length > 200)
    throw new MoneyError("INVALID_DEVICE");
  if (!input.grantId || input.grantId.length > 200)
    throw new MoneyError("INVALID_GRANT");
  if (input.scope !== PAIRING_PERMISSION_SCOPE)
    throw new MoneyError("INVALID_SCOPE");
  if (!Number.isSafeInteger(input.nowMs) || input.nowMs < 0)
    throw new MoneyError("INVALID_TIME");
  return {
    deviceId: input.deviceId,
    grantId: input.grantId,
    issuedAt: input.nowMs,
    expiresAt: input.nowMs + PAIRING_TTL_SECONDS * 1000,
    scope: input.scope,
  };
}

export function assertGrantValid(grant: PairingGrant, nowMs: number): true {
  if (grant.scope !== PAIRING_PERMISSION_SCOPE)
    throw new MoneyError("INVALID_SCOPE");
  if (nowMs >= grant.expiresAt) throw new MoneyError("GRANT_EXPIRED");
  if (nowMs < grant.issuedAt) throw new MoneyError("GRANT_NOT_YET_VALID");
  return true;
}

/**
 * يتحقق من حِمل قادم من الإضافة. يرفض أي حقل محظور بغض النظر عن قيمته.
 */
export function validateExtensionPayload(payload: unknown): {
  fields: Record<string, string | number>;
} {
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    throw new MoneyError("INVALID_PAYLOAD");
  const keys = Object.keys(payload as Record<string, unknown>);
  for (const k of keys) {
    if ((EXTENSION_FORBIDDEN_FIELDS as readonly string[]).includes(k.toLowerCase()))
      throw new MoneyError(`FORBIDDEN_FIELD:${k}`);
    if (!(EXTENSION_UPLOAD_FIELDS as readonly string[]).includes(k))
      throw new MoneyError(`UNEXPECTED_FIELD:${k}`);
  }
  if (!keys.includes("sku")) throw new MoneyError("MISSING_SKU");
  return { fields: payload as Record<string, string | number> };
}
