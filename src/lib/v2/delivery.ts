/**
 * P10 — الطرود والفرز والتسليم (B02/B18).
 *
 *  - B02: فصل الاستقبال والتجهيز والشراء والطرد والاستلام؛ عملية لها طرود متعددة
 *         ودفعة لها مشتريات متعددة.
 *  - B18: وصول وتسليم جزئيان، QR وإثبات، مسح مزدوج/مزور مرفوض،
 *         حالة تالف/ناقص، وحد كمية، وموظف ووقت مسجّلان.
 *
 * يُربط الاعتراف بالإيراد بالكمية المسلَّمة فعلياً (FIN-RECOGNITION).
 */
import { MoneyError } from "./exact-money";

export type ParcelStage =
  | "received" // استلام
  | "preparing" // تجهيز
  | "purchased" // شراء
  | "in-parcel" // داخل طرد
  | "delivered"; // تسليم

export type Parcel = {
  id: string;
  orderId: string;
  /** الكمية المخصصة لهذا الطرد من البند. */
  quantity: number;
  stage: ParcelStage;
  deliveredQuantity: number;
  damagedQuantity: number;
  missingQuantity: number;
};

/**
 * B02 — يتحقق أن مجموع كميات الطرود للطلب لا يتجاوز الكمية المطلوبة.
 */
export function assertParcelQuantities(input: {
  orderedQuantity: number;
  parcels: readonly Pick<Parcel, "id" | "quantity">[];
}): true {
  if (
    !Number.isSafeInteger(input.orderedQuantity) ||
    input.orderedQuantity < 1
  )
    throw new MoneyError("INVALID_ORDER_QUANTITY");
  const seen = new Set<string>();
  let total = 0;
  for (const p of input.parcels) {
    if (!p.id || seen.has(p.id)) throw new MoneyError("DUPLICATE_PARCEL");
    seen.add(p.id);
    if (!Number.isSafeInteger(p.quantity) || p.quantity < 1)
      throw new MoneyError("INVALID_PARCEL_QUANTITY");
    total += p.quantity;
  }
  if (total > input.orderedQuantity) throw new MoneyError("PARCELS_EXCEED_ORDER");
  return true;
}

/**
 * انتقال مرحلة الطرد بترتيب صارم؛ لا رجوع للخلف بدون تصحيح موثق.
 */
const STAGE_ORDER: ParcelStage[] = [
  "received",
  "preparing",
  "purchased",
  "in-parcel",
  "delivered",
];

export function advanceParcelStage(parcel: Parcel, next: ParcelStage): Parcel {
  const from = STAGE_ORDER.indexOf(parcel.stage);
  const to = STAGE_ORDER.indexOf(next);
  if (to < 0) throw new MoneyError("INVALID_STAGE");
  if (to !== from + 1) throw new MoneyError("INVALID_STAGE_TRANSITION");
  return { ...parcel, stage: next };
}

// ─────────────────────────────────────────────────────────────
// B18 — QR scan with double/fake rejection
// ─────────────────────────────────────────────────────────────

export type ScanRecord = {
  /** معرّف المسح (رمز QR). */
  token: string;
  parcelId: string;
  staffId: string;
  at: string;
};

export type ScanLedger = {
  /** التوكنات الصالحة المسموح مسحها، مرتبطة بطرد محدد. */
  validTokens: ReadonlyMap<string, string>;
  /** التوكنات الممسوحة سابقاً (لمنع المسح المزدوج). */
  used: Set<string>;
};

export function createScanLedger(
  valid: readonly { token: string; parcelId: string }[],
): ScanLedger {
  const validTokens = new Map<string, string>();
  for (const v of valid) {
    if (!v.token) throw new MoneyError("INVALID_TOKEN");
    if (validTokens.has(v.token)) throw new MoneyError("DUPLICATE_TOKEN");
    validTokens.set(v.token, v.parcelId);
  }
  return { validTokens, used: new Set() };
}

/**
 * مسح QR: يرفض التوكن المزور (غير موجود) والممسوح مسبقاً (مزدوج).
 * يسجّل الموظف والوقت.
 */
export function scan(
  ledger: ScanLedger,
  input: { token: string; staffId: string; at: string; parcelId?: string },
): ScanRecord & { ledger: ScanLedger } {
  if (!input.staffId) throw new MoneyError("STAFF_REQUIRED");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input.at))
    throw new MoneyError("INVALID_INSTANT");
  const mapped = ledger.validTokens.get(input.token);
  if (!mapped) throw new MoneyError("INVALID_TOKEN");
  if (ledger.used.has(input.token)) throw new MoneyError("ALREADY_SCANNED");
  if (input.parcelId && input.parcelId !== mapped)
    throw new MoneyError("TOKEN_PARCEL_MISMATCH");
  ledger.used.add(input.token);
  return {
    token: input.token,
    parcelId: mapped,
    staffId: input.staffId,
    at: input.at,
    ledger,
  };
}

/**
 * تسجيل استلام/تسليم كمية من طرد مع دعم الجزئي والتالف والناقص.
 * الحد: لا يتجاوز quantity المخصصة للطرد.
 */
export function recordDelivery(input: {
  parcel: Parcel;
  deliveredQuantity: number;
  damagedQuantity: number;
  missingQuantity: number;
}): Parcel {
  const { parcel } = input;
  const nums = [
    input.deliveredQuantity,
    input.damagedQuantity,
    input.missingQuantity,
  ];
  if (nums.some((n) => !Number.isSafeInteger(n) || n < 0))
    throw new MoneyError("INVALID_QUANTITY");
  if (input.deliveredQuantity < 1 && parcel.deliveredQuantity === 0)
    throw new MoneyError("NOTHING_DELIVERED");
  const accounted =
    parcel.deliveredQuantity +
    input.deliveredQuantity +
    parcel.damagedQuantity +
    input.damagedQuantity +
    parcel.missingQuantity +
    input.missingQuantity;
  if (accounted > parcel.quantity) throw new MoneyError("EXCEEDS_PARCEL_QUANTITY");
  return {
    ...parcel,
    deliveredQuantity: parcel.deliveredQuantity + input.deliveredQuantity,
    damagedQuantity: parcel.damagedQuantity + input.damagedQuantity,
    missingQuantity: parcel.missingQuantity + input.missingQuantity,
  };
}

/**
 * يحسب نصيب الإيراد المعترف به من الطرد وفق الكمية المسلَّمة فعلياً،
 * استناداً إلى سعر الوحدة الصافي المعتمد. التالف/الناقص لا يُعترف به.
 */
export function recognizedForParcel(input: {
  netUnitPriceMinor: string;
  parcel: Parcel;
}): { recognizedQuantity: number; recognizedMinor: string; pendingQuantity: number } {
  if (!/^(0|[1-9][0-9]{0,17})$/.test(input.netUnitPriceMinor))
    throw new MoneyError("INVALID_PRICE");
  const unit = BigInt(input.netUnitPriceMinor);
  const recognizedQuantity = input.parcel.deliveredQuantity;
  return {
    recognizedQuantity,
    recognizedMinor: (unit * BigInt(recognizedQuantity)).toString(),
    pendingQuantity: input.parcel.quantity - recognizedQuantity,
  };
}

/**
 * إلغاء حركة: لا يُعاد فتح الكمية تلقائياً؛ يُسجَّل تصحيح موثق.
 */
export function cancelDelivery(input: {
  parcel: Parcel;
  quantityToReverse: number;
  reason: string;
  at: string;
}): { parcel: Parcel; correction: { quantity: number; reason: string; at: string } } {
  if (
    !Number.isSafeInteger(input.quantityToReverse) ||
    input.quantityToReverse < 1 ||
    input.quantityToReverse > input.parcel.deliveredQuantity
  )
    throw new MoneyError("INVALID_REVERSAL");
  const r = input.reason?.trim() ?? "";
  if (r.length < 10 || r.length > 500) throw new MoneyError("REASON_REQUIRED");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input.at))
    throw new MoneyError("INVALID_INSTANT");
  return {
    parcel: {
      ...input.parcel,
      deliveredQuantity:
        input.parcel.deliveredQuantity - input.quantityToReverse,
    },
    correction: { quantity: input.quantityToReverse, reason: r, at: input.at },
  };
}
