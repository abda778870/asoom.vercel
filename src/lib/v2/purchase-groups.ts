/**
 * P07 — مجموعات الشراء والحجوزات (B10/B11).
 *
 * القواعد الملزمة:
 *  - لا شراء قبل دفع مكتمل، أو استثناء دفع مصرَّح وموثَّق (B10).
 *  - حجز كمية بمعرّف مجموعة دائم؛ الملكية (عميل/مجموعة) لا تُخلط (B11).
 *  - تعديل حجز غير مشترى فقط، وبتزامن آمن (revision check).
 *  - منع إعادة الشراء: الكمية المحجوزة لا تتجاوز المطلوبة، والكمية المشتراة
 *    تُستنزف من الحجز مرة واحدة فقط.
 *
 * طبقة نطاق خالصة. لا DB/HTTP/UI. التخزين في P07 migration لاحقاً.
 */
import { MoneyError } from "./exact-money";

/** مفتاح استثناء الدفع: صلاحية صريحة + سبب موثق. */
export const PAYMENT_EXCEPTION_PERMISSION = "purchase.payment-exception" as const;
export const PAYMENT_EXCEPTION_REASON_MIN = 10;
export const PAYMENT_EXCEPTION_REASON_MAX = 500;

export type PaymentStatus =
  | "unpaid"
  | "partial"
  | "paid"
  | "exception-approved";

export type PaymentException = {
  approvedBy: string;
  reason: string;
  at: string;
};

export type ReservationState = "reserved" | "purchased" | "released";

export type Reservation = {
  id: string;
  groupId: string;
  customerId: string;
  sku: string;
  /** الكمية المحجوزة ضمن المجموعة. */
  reservedQuantity: number;
  /** الكمية المشتراة فعلياً (<= reserved). */
  purchasedQuantity: number;
  state: ReservationState;
  /** رقم إصدار للتزامن المتفائل. */
  revision: number;
  createdAt: string;
};

export type PurchaseGroup = {
  id: string;
  customerId: string;
  paymentStatus: PaymentStatus;
  paymentException?: PaymentException;
  /** مفتاح عملية فريد يمنع الإرسال المزدوج. */
  operationKey: string;
  createdAt: string;
};

/**
 * حارس B10: هل يُسمح بالشراء الآن؟
 * مكتمل الدفع، أو استثناء مصرَّح كامل الحقول (صلاحية + سبب + مدقق).
 */
export function assertPurchaseAllowed(
  group: PurchaseGroup,
  actor: { userId: string; permissions: readonly string[] },
): true {
  if (group.paymentStatus === "paid") {
    if (group.paymentException)
      throw new MoneyError("EXCEPTION_ON_PAID_GROUP");
    return true;
  }
  if (group.paymentStatus === "exception-approved") {
    const ex = group.paymentException;
    if (!ex) throw new MoneyError("EXCEPTION_DETAILS_REQUIRED");
    if (!actor.permissions.includes(PAYMENT_EXCEPTION_PERMISSION))
      throw new MoneyError("EXCEPTION_PERMISSION_REQUIRED");
    if (ex.approvedBy !== actor.userId)
      throw new MoneyError("EXCEPTION_APPROVER_MISMATCH");
    const r = ex.reason?.trim() ?? "";
    if (
      r.length < PAYMENT_EXCEPTION_REASON_MIN ||
      r.length > PAYMENT_EXCEPTION_REASON_MAX
    )
      throw new MoneyError("EXCEPTION_REASON_REQUIRED");
    if (!/^\d{4}-\d{2}-\d{2}T/.test(ex.at))
      throw new MoneyError("EXCEPTION_TIMESTAMP_REQUIRED");
    return true;
  }
  throw new MoneyError("PAYMENT_INCOMPLETE");
}

/**
 * ينشئ حجزاً ويضمن:
 *  - الملكية: customerId للمجموعة = customerId للحجز.
 *  - الكمية موجبة وفي الحد.
 */
export function createReservation(input: {
  id: string;
  group: PurchaseGroup;
  customerId: string;
  sku: string;
  reservedQuantity: number;
  at: string;
}): Reservation {
  if (input.customerId !== input.group.customerId)
    throw new MoneyError("MIXED_OWNERSHIP");
  if (!input.sku || input.sku.length > 200) throw new MoneyError("INVALID_SKU");
  if (
    !Number.isSafeInteger(input.reservedQuantity) ||
    input.reservedQuantity < 1 ||
    input.reservedQuantity > 10000
  )
    throw new MoneyError("INVALID_QUANTITY");
  return {
    id: input.id,
    groupId: input.group.id,
    customerId: input.customerId,
    sku: input.sku,
    reservedQuantity: input.reservedQuantity,
    purchasedQuantity: 0,
    state: "reserved",
    revision: 1,
    createdAt: input.at,
  };
}

/** تعديل حجز غير مشترى فقط، مع تحقق الإصدار (تزامن متفائل). */
export function adjustReservation(input: {
  reservation: Reservation;
  expectedRevision: number;
  newQuantity: number;
}): Reservation {
  const r = input.reservation;
  if (r.state !== "reserved") throw new MoneyError("RESERVATION_NOT_EDITABLE");
  if (r.revision !== input.expectedRevision)
    throw new MoneyError("STALE_REVISION");
  if (
    !Number.isSafeInteger(input.newQuantity) ||
    input.newQuantity < 1 ||
    input.newQuantity > 10000
  )
    throw new MoneyError("INVALID_QUANTITY");
  if (input.newQuantity < r.purchasedQuantity)
    throw new MoneyError("BELOW_PURCHASED");
  return {
    ...r,
    reservedQuantity: input.newQuantity,
    revision: r.revision + 1,
  };
}

/**
 * شراء كمية: يُستنزف الحجز مرة واحدة ولا يتجاوز المتبقي.
 * شراء الكمية كاملة ينقل الحالة إلى purchased.
 */
export function purchaseQuantity(input: {
  reservation: Reservation;
  quantity: number;
  expectedRevision: number;
}): Reservation {
  const r = input.reservation;
  if (r.state !== "reserved")
    throw new MoneyError("ALREADY_PURCHASED_OR_RELEASED");
  if (r.revision !== input.expectedRevision)
    throw new MoneyError("STALE_REVISION");
  if (
    !Number.isSafeInteger(input.quantity) ||
    input.quantity < 1
  )
    throw new MoneyError("INVALID_QUANTITY");
  const remaining = r.reservedQuantity - r.purchasedQuantity;
  if (input.quantity > remaining) throw new MoneyError("EXCEEDS_RESERVED");
  const purchased = r.purchasedQuantity + input.quantity;
  return {
    ...r,
    purchasedQuantity: purchased,
    state: purchased === r.reservedQuantity ? "purchased" : "reserved",
    revision: r.revision + 1,
  };
}

/** تحرير حجز غير مشترى فقط — وبمعاملة (المسؤولية على طبقة DB). */
export function releaseReservation(input: {
  reservation: Reservation;
  expectedRevision: number;
}): Reservation {
  const r = input.reservation;
  if (r.state === "purchased")
    throw new MoneyError("CANNOT_RELEASE_PURCHASED");
  if (r.revision !== input.expectedRevision)
    throw new MoneyError("STALE_REVISION");
  if (r.purchasedQuantity > 0)
    throw new MoneyError("PARTIALLY_PURCHASED_RELEASE_FORBIDDEN");
  return { ...r, state: "released", revision: r.revision + 1 };
}

/**
 * موازنة تخصيصات: يضمن أن أي تخصيص مجموع لا يتجاوز الاحتياطي،
 * ولا تُخصص الكمية نفسها مرتين (منع إعادة الشراء).
 */
export function assertAllocationBalanced(allocations: {
  reservedQuantity: number;
  allocated: readonly { reservationId: string; quantity: number }[];
}): true {
  const seen = new Set<string>();
  let total = 0;
  for (const a of allocations.allocated) {
    if (seen.has(a.reservationId)) throw new MoneyError("DOUBLE_ALLOCATION");
    seen.add(a.reservationId);
    if (!Number.isSafeInteger(a.quantity) || a.quantity < 0)
      throw new MoneyError("INVALID_ALLOCATION");
    total += a.quantity;
  }
  if (total > allocations.reservedQuantity)
    throw new MoneyError("ALLOCATION_EXCEEDS_RESERVED");
  return true;
}
