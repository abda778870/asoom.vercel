import { normalizeOrderItems } from "./order-items";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
export const RECOVERY_LIMIT = 3_000_000;
const collections = [
  "customers",
  "departments",
  "orders",
  "payments",
  "expenses",
  "activities",
  "profiles",
  "media",
] as const;
export type RecoverySnapshot = {
  format: "ASOOM-PORTABLE";
  version: 2;
  backupId: string;
  createdAt: string;
} & Record<(typeof collections)[number], Record<string, unknown>[]>;
export function validateSnapshot(value: unknown): RecoverySnapshot {
  const data = value as RecoverySnapshot;
  if (
    !data ||
    data.format !== "ASOOM-PORTABLE" ||
    data.version !== 2 ||
    typeof data.backupId !== "string" ||
    !/^[0-9a-f-]{36}$/.test(data.backupId) ||
    !Number.isFinite(Date.parse(data.createdAt))
  )
    throw new Error(
      "صيغة نسخة الاسترجاع غير مدعومة. اختاري ملف ASOOM المشفّر، وليس تصدير JSON القديم أو SQL.",
    );
  for (const key of collections) {
    if (
      !Array.isArray(data[key]) ||
      data[key].length > 20000 ||
      data[key].some(
        (row) => !row || typeof row !== "object" || Array.isArray(row),
      )
    )
      throw new Error("نسخة ناقصة أو أكبر من حدود الاسترجاع من الواجهة.");
  }
  for (const row of [
    ...data.customers,
    ...data.orders,
    ...data.payments,
    ...data.expenses,
    ...data.activities,
  ]) {
    if (
      row.deleted_at != null &&
      (typeof row.deleted_at !== "string" ||
        !Number.isFinite(Date.parse(row.deleted_at)))
    )
      throw new Error("تاريخ سلة المحذوفات غير صالح في النسخة");
    if (
      row.deleted_by != null &&
      (typeof row.deleted_by !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(row.deleted_by) ||
        row.deleted_at == null)
    )
      throw new Error("بيانات حذف غير صالحة في النسخة");
  }
  for (const order of data.orders) {
    const mode = order.pricing_mode ?? "manual";
    if (mode !== "manual" && mode !== "per_item")
      throw new Error("طريقة تسعير غير صالحة في النسخة");
    if (order.items != null) {
      const parsed = normalizeOrderItems(order.items, mode);
      if (
        parsed.quantity !== order.quantity ||
        (mode === "per_item" && parsed.total !== Number(order.total))
      )
        throw new Error("منتجات النسخة لا تطابق إجمالي الطلب أو كميته");
    } else if (mode !== "manual")
      throw new Error("أسعار المنتجات مفقودة من النسخة");
  }
  const paths = new Set<string>();
  for (const media of data.media) {
    if (
      media.status !== "sent" ||
      typeof media.path !== "string" ||
      !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png)$/.test(media.path) ||
      typeof media.file_id !== "string" ||
      !/^[A-Za-z0-9_-]{5,512}$/.test(media.file_id) ||
      typeof media.bot_id !== "string" ||
      !/^\d{5,20}$/.test(media.bot_id) ||
      !["image/jpeg", "image/png"].includes(String(media.mime_type)) ||
      paths.has(media.path)
    )
      throw new Error("مراجع تليجرام في النسخة غير صالحة.");
    paths.add(media.path);
  }
  for (const order of data.orders) {
    for (const item of (order.items || []) as { image?: string }[]) {
      if (item.image && !paths.has(item.image))
        throw new Error("صورة منتج في النسخة بلا مرجع تليجرام محفوظ");
    }
  }
  for (const row of [...data.orders, ...data.payments]) {
    for (const field of ["image", "receipt"])
      if (row[field] && !paths.has(String(row[field])))
        throw new Error("النسخة تحتوي مرفقاً بلا مرجع تليجرام محفوظ.");
    if (
      row.number !== undefined &&
      (!Number.isSafeInteger(row.number) || Number(row.number) < 1)
    )
      throw new Error("رقم فاتورة غير صالح في النسخة.");
  }
  return data;
}
function passwordKey(password: string, salt: Buffer) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 128
  )
    throw new Error(
      "كلمة تشفير النسخة مطلوبة: من 12 إلى 128 حرفاً. احتفظي بها خارج تليجرام.",
    );
  return scryptSync(password, salt, 32, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 32 * 1024 * 1024,
  });
}
export function encryptRecoveryBundle(
  snapshot: unknown,
  password: string,
): Buffer {
  const plain = Buffer.from(JSON.stringify(validateSnapshot(snapshot)));
  if (plain.length > 2_000_000)
    throw new Error(
      "البيانات أكبر من حد نسخة الاسترجاع في الواجهة. استخدمي النسخة اليومية الكاملة وأداة pg_restore.",
    );
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", passwordKey(password, salt), iv);
  cipher.setAAD(Buffer.from("ASOOM-RECOVERY-v2"));
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.from(
    JSON.stringify({
      format: "ASOOM-ENCRYPTED",
      version: 2,
      salt: salt.toString("base64url"),
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
      data: data.toString("base64url"),
    }),
  );
}
export function decryptRecoveryBundle(
  bytes: Buffer,
  password: string,
): RecoverySnapshot {
  if (bytes.length > RECOVERY_LIMIT)
    throw new Error("ملف الاسترجاع أكبر من 3 ميجابايت.");
  try {
    const value = JSON.parse(bytes.toString());
    if (
      value.format !== "ASOOM-ENCRYPTED" ||
      value.version !== 2 ||
      !["salt", "iv", "tag", "data"].every(
        (key) => typeof value[key] === "string",
      )
    )
      throw new Error();
    const salt = Buffer.from(value.salt, "base64url"),
      iv = Buffer.from(value.iv, "base64url"),
      tag = Buffer.from(value.tag, "base64url");
    if (salt.length !== 16 || iv.length !== 12 || tag.length !== 16)
      throw new Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      passwordKey(password, salt),
      iv,
    );
    decipher.setAAD(Buffer.from("ASOOM-RECOVERY-v2"));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(value.data, "base64url")),
      decipher.final(),
    ]);
    return validateSnapshot(JSON.parse(plain.toString()));
  } catch {
    throw new Error(
      "تعذر فتح النسخة: كلمة التشفير غير صحيحة أو الملف تالف/غير مدعوم. لم نغيّر قاعدة البيانات.",
    );
  }
}
export const recoveryHash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
export function recoverySummary(snapshot: RecoverySnapshot) {
  return {
    backupId: snapshot.backupId,
    createdAt: snapshot.createdAt,
    counts: Object.fromEntries(
      collections.map((key) => [key, snapshot[key].length]),
    ),
    botIds: [...new Set(snapshot.media.map((row) => row.bot_id))],
  };
}
