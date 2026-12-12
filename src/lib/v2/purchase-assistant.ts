/**
 * P08 — المساعد والشراء الفعلي (B11–B13).
 *
 * القواعد الملزمة:
 *  - القائمة الداخلية أولاً: تُدار يدوياً دون إضافة آلية للسلة، ودون DOM
 *    أو cookies أو أي اتصال بشبكة المزود أو fetch.
 *  - الإضافة إلى السلة ≠ شراء (B12): حالة checkout مجهولة تُعالج كـ unknown
 *    ولا تُعتبر شراء ناجحاً.
 *  - استئناف بعد إغلاق المتصفح دون فقد الحالة (progress snapshot).
 *  - لا دفع آلي ولا إرسال بيانات بطاقة.
 *
 * طبقة نطاق خالصة: لا fetch/DOM/cookies. قابلة للاختبار بالكامل.
 */
import { MoneyError } from "./exact-money";

export const PURCHASE_ASSISTANT_ALLOWED_ACTIONS = [
  "list.add", // إضافة يدوية للقائمة الداخلية
  "list.edit",
  "list.remove",
  "progress.save",
  "supplier.order.record", // تسجيل طلب مزود بعد تأكيده يدوياً
] as const;

export const PURCHASE_ASSISTANT_FORBIDDEN_ACTIONS = [
  "dom.inject", // لا حقن DOM
  "cookies.read", // لا قراءة cookies
  "network.fetch", // لا اتصال شبكي
  "cart.auto-add", // لا إضافة آلية للسلة
  "payment.auto", // لا دفع آلي
  "card.capture", // لا التقاط بطاقة
] as const;

export type AssistantAction =
  | (typeof PURCHASE_ASSISTANT_ALLOWED_ACTIONS)[number]
  | (typeof PURCHASE_ASSISTANT_FORBIDDEN_ACTIONS)[number];

/**
 * حارس: يرفض أي فعل محظور برسالة صريحة.
 * لا يوجد أي مسار يسمح بفعل محظور.
 */
export function assertAssistantActionAllowed(action: AssistantAction): true {
  if (
    (PURCHASE_ASSISTANT_FORBIDDEN_ACTIONS as readonly string[]).includes(action)
  )
    throw new MoneyError(`FORBIDDEN_ASSISTANT_ACTION:${action}`);
  if (
    !(PURCHASE_ASSISTANT_ALLOWED_ACTIONS as readonly string[]).includes(action)
  )
    throw new MoneyError(`UNKNOWN_ASSISTANT_ACTION:${action}`);
  return true;
}

export type ListItem = {
  /** معرّف دائم داخلي. */
  itemId: string;
  sku: string;
  title: string;
  quantity: number;
  /** سعر الوحدة كما أدخله المستخدم يدوياً (اختياري). */
  unitPriceMinor?: string;
  currency: "YER" | "SAR" | "USD";
  note?: string;
};

export type InternalList = {
  id: string;
  customerId: string;
  items: ListItem[];
  /** إصدار للتزامن. */
  revision: number;
};

/**
 * إضافة عنصر يدوياً للقائمة الداخلية. لا تُلمس أي سلة خارجية.
 */
export function addListItem(input: {
  list: InternalList;
  item: Omit<ListItem, "itemId"> & { itemId: string };
}): InternalList {
  validateItem(input.item);
  if (input.list.items.some((i) => i.itemId === input.item.itemId))
    throw new MoneyError("DUPLICATE_ITEM");
  if (input.list.items.length >= 500) throw new MoneyError("LIST_LIMIT");
  return {
    ...input.list,
    items: [...input.list.items, { ...input.item }],
    revision: input.list.revision + 1,
  };
}

export function editListItem(input: {
  list: InternalList;
  itemId: string;
  patch: Partial<Omit<ListItem, "itemId">>;
  expectedRevision: number;
}): InternalList {
  if (input.list.revision !== input.expectedRevision)
    throw new MoneyError("STALE_REVISION");
  const idx = input.list.items.findIndex((i) => i.itemId === input.itemId);
  if (idx < 0) throw new MoneyError("ITEM_NOT_FOUND");
  const next = { ...input.list.items[idx], ...input.patch };
  validateItem(next);
  const items = input.list.items.slice();
  items[idx] = next;
  return { ...input.list, items, revision: input.list.revision + 1 };
}

export function removeListItem(input: {
  list: InternalList;
  itemId: string;
  expectedRevision: number;
}): InternalList {
  if (input.list.revision !== input.expectedRevision)
    throw new MoneyError("STALE_REVISION");
  const items = input.list.items.filter((i) => i.itemId !== input.itemId);
  if (items.length === input.list.items.length)
    throw new MoneyError("ITEM_NOT_FOUND");
  return { ...input.list, items, revision: input.list.revision + 1 };
}

function validateItem(item: Omit<ListItem, "itemId"> & { itemId: string }) {
  if (!item.itemId) throw new MoneyError("INVALID_ITEM_ID");
  if (!item.sku || item.sku.length > 200) throw new MoneyError("INVALID_SKU");
  if (!item.title || item.title.length > 300) throw new MoneyError("INVALID_TITLE");
  if (
    !Number.isSafeInteger(item.quantity) ||
    item.quantity < 1 ||
    item.quantity > 10000
  )
    throw new MoneyError("INVALID_QUANTITY");
  if (item.unitPriceMinor !== undefined) {
    if (!/^(0|[1-9][0-9]{0,17})$/.test(item.unitPriceMinor))
      throw new MoneyError("INVALID_PRICE");
  }
  if (!["YER", "SAR", "USD"].includes(item.currency))
    throw new MoneyError("INVALID_CURRENCY");
}

/** حالة دفع/شراء المزود — الإضافة للسلة لا تعني شراء. */
export type SupplierCheckoutState =
  | "not-started"
  | "cart-populated" // أُضيف للسلة فقط
  | "checkout-unknown" // حالة checkout غير مؤكدة
  | "order-confirmed" // أكّد المزود يدوياً
  | "abandoned";

export type ProgressSnapshot = {
  listId: string;
  state: SupplierCheckoutState;
  /** خطوة أخيرة مؤكدة، للاستئناف بعد إغلاق المتصفح. */
  lastConfirmedStep: string;
  savedAt: string;
};

/**
 * يحفظ تقدم الشراء لاستئنافه. لا يعتمد على متصفح حي.
 */
export function saveProgress(input: {
  snapshot: ProgressSnapshot;
  state: SupplierCheckoutState;
  lastConfirmedStep: string;
  at: string;
}): ProgressSnapshot {
  if (!input.lastConfirmedStep || input.lastConfirmedStep.length > 200)
    throw new MoneyError("INVALID_STEP");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(input.at))
    throw new MoneyError("INVALID_INSTANT");
  return {
    listId: input.snapshot.listId,
    state: input.state,
    lastConfirmedStep: input.lastConfirmedStep,
    savedAt: input.at,
  };
}

/**
 * حاسم B12: هل تُعد هذه الحالة شراءً مؤكداً؟
 * الإضافة للسلة أو checkout المجهول لا يُعدّان شراء.
 */
export function isConfirmedPurchase(state: SupplierCheckoutState): boolean {
  return state === "order-confirmed";
}

/**
 * تسجيل طلب مزود. يرفض أي محاولة لتسجيل طلب من حالة غير مؤكدة.
 * لا يرسل أي طلب فعلي — تسجيل فقط بعد تأكيد يدوي.
 */
export function recordSupplierOrder(input: {
  list: InternalList;
  snapshot: ProgressSnapshot;
  supplierOrderRef: string;
  at: string;
}): {
  supplierOrderRef: string;
  listId: string;
  recordedAt: string;
  itemCount: number;
} {
  if (!isConfirmedPurchase(input.snapshot.state))
    throw new MoneyError("PURCHASE_NOT_CONFIRMED");
  if (
    !input.supplierOrderRef ||
    input.supplierOrderRef.length > 200 ||
    /[\x00-\x1f]/.test(input.supplierOrderRef)
  )
    throw new MoneyError("INVALID_SUPPLIER_ORDER_REF");
  if (input.snapshot.listId !== input.list.id)
    throw new MoneyError("LIST_MISMATCH");
  return {
    supplierOrderRef: input.supplierOrderRef,
    listId: input.list.id,
    recordedAt: input.at,
    itemCount: input.list.items.length,
  };
}

/**
 * مطابقة checkout: يقارن ما ظنه المستخدم بالحالة الفعلية المبلَّغة يدوياً.
 * أي تعارض يُصنَّف كمجهول ولا يُعد شراءً.
 */
export function reconcileCheckout(input: {
  claimedState: SupplierCheckoutState;
  observedState: SupplierCheckoutState;
}): {
  reconciled: boolean;
  finalState: SupplierCheckoutState;
  requiresManualReview: boolean;
} {
  if (input.claimedState === input.observedState)
    return {
      reconciled: true,
      finalState: input.observedState,
      requiresManualReview: false,
    };
  // اختلاف ⇒ لا ندّعي شراءً؛ يحتاج مراجعة يدوية.
  return {
    reconciled: false,
    finalState: "checkout-unknown",
    requiresManualReview: true,
  };
}
