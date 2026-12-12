/**
 * ASOOM-V2-FINANCIAL-POLICY-002 — المالك اعتمد القرارات المالية الخمسة صراحةً.
 *
 * هذا الملف هو مصدر الحقيقة الوحيد لأي سياسة مالية في V2.
 * كل دالة محاسبية تستقبل سياسة صريحة؛ لا توجد قيم افتراضية صامتة.
 *
 * سابقة: P06 كان موقوفاً على financial-policy-001 (defaults_applied:false).
 * هذه النسخة تنفّذ قرارات المالك الخمسة وتُلغي حالة BLOCKED.
 */
import type { Rounding } from "./exact-money";
import { MoneyError } from "./exact-money";

export const FINANCIAL_POLICY_ID = "ASOOM-V2-FINANCIAL-POLICY-002" as const;

/** العملات التشغيلية المعتمدة للمالك، مع دقة كل عملة صريحة. */
export type CurrencySpec = { code: string; exponent: number };
export const OPERATING_CURRENCIES: readonly CurrencySpec[] = [
  { code: "YER", exponent: 0 }, // ريال يمني — بلا كسور نقدية متداولة
  { code: "SAR", exponent: 2 },
  { code: "USD", exponent: 2 },
] as const;

export function currencyExponent(code: string): number {
  const spec = OPERATING_CURRENCIES.find((c) => c.code === code);
  if (!spec) throw new MoneyError("UNSUPPORTED_CURRENCY");
  return spec.exponent;
}

// ─────────────────────────────────────────────────────────────
// 1) FIN-DISCOUNT
//    خصم المنتج أولاً، ثم خصم الفاتورة على صافي المنتجات المؤهلة.
//    الشحن ورسوم الخدمة مستثناة من الخصومات افتراضياً.
//    HALF_UP وفق دقة العملة، مع توزيع حتمي لفروقات التقريب.
// ─────────────────────────────────────────────────────────────
export type DiscountOrder = "line-then-invoice";
export const DISCOUNT_ORDER: DiscountOrder = "line-then-invoice";

export const DISCOUNT_ROUNDING: Rounding = "half-up";

/** أي الرسوم معفاة من الخصم؟ الشحن والخدمات افتراضياً. */
export type FeeClass = "shipping" | "service" | "product";
export const DISCOUNT_EXEMPT_FEE_CLASSES: readonly FeeClass[] = [
  "shipping",
  "service",
] as const;

export function isDiscountEligible(cls: FeeClass): boolean {
  return !DISCOUNT_EXEMPT_FEE_CLASSES.includes(cls);
}

/**
 * أساس خصم الفاتورة: صافي المنتجات المؤهلة بعد خصومات البنود.
 * صريح ودقيق: لا يخلط الضريبة أو الشحن أو الرسوم.
 */
export type InvoiceDiscountBase = "net-eligible-products";
export const INVOICE_DISCOUNT_BASE: InvoiceDiscountBase =
  "net-eligible-products";

/**
 * توزيع الخصم على البنود يُثبَّت عند اعتماد الفاتورة لضمان دقة الاسترداد الجزئي.
 * مفتاح التوزيع هو UUID البند الدائم، وليس موضع العرض.
 */
export const DISCOUNT_ALLOCATION_LOCKED_AT = "invoice-approval" as const;

// ─────────────────────────────────────────────────────────────
// 2) FIN-ZERO-FEES
//    يُسمح بالبنود/الفواتير الصفرية بصلاحية إدارية وسبب موثق.
//    لا تُنشأ دفعات وهمية. الاسترداد وفق صافي السعر المعتمد.
// ─────────────────────────────────────────────────────────────
export const ZERO_VALUE_ALLOWED = true as const;

/** الصفرية تتطلب دائماً سبباً موثقاً وصلاحية إدارية محددة. */
export const ZERO_VALUE_REQUIRED_PERMISSION = "invoice.zero.authorize" as const;
export const ZERO_VALUE_REQUIRED_REASON_MIN_LENGTH = 8;
export const ZERO_VALUE_REQUIRED_REASON_MAX_LENGTH = 500;

/** لا دفعات وهمية للفواتير الصفرية — مبلغ الدفع يجب أن يكون > 0. */
export const ZERO_TOTAL_PAYMENT_FORBIDDEN = true as const;

/** الرسوم تُرد بصورة مستقلة وموثقة عن المنتجات. */
export const FEE_REFUND_SEPARATE_FROM_PRODUCTS = true as const;

// ─────────────────────────────────────────────────────────────
// 3) FIN-FX
//    فصل العملات وعدم جمع مبالغ مختلفة العملات مباشرة.
//    سعر صرف يدوي معتمد، يُثبَّت السعر والاتجاه والمصدر.
//    الاسترداد بعملة الفاتورة، أو بعملة بديلة بموافقة موثقة.
// ─────────────────────────────────────────────────────────────
export const MIXED_CURRENCY_SUMMATION_ALLOWED = false as const;

/** لا تحويل تلقائي عبر مزود خارجي — السعر يدوي معتمد فقط. */
export const FX_RATE_SOURCE = "manual-approved" as const;
export const FX_RATE_MUST_BE_FROZEN = true as const;

/** الاسترداد الافتراضي بعملة الفاتورة الأصلية. */
export const REFUND_CURRENCY_DEFAULT = "invoice-currency" as const;
/** العملة البديلة تحتاج موافقة موثقة صريحة. */
export const REFUND_ALT_CURRENCY_REQUIRES_APPROVAL = true as const;
export const REFUND_ALT_CURRENCY_APPROVAL_PERMISSION =
  "refund.alt-currency.approve" as const;

// ─────────────────────────────────────────────────────────────
// 4) FIN-RECOGNITION
//    الإيراد يُعترف عند تسليم الكمية الفعلية للعميل.
//    الدفعات المقدمة منفصلة عن الإيرادات المحققة.
//    التكلفة المجهولة NULL وليست صفراً.
//    لا أرباح نهائية غير مؤكدة.
// ─────────────────────────────────────────────────────────────
export type RecognitionEvent = "actual-delivery";
export const REVENUE_RECOGNITION_EVENT: RecognitionEvent = "actual-delivery";

/** الاعتراف بالكمية الفعلية المسلَّمة، لا الكمية المطلوبة أو المدفوعة. */
export const RECOGNITION_BASIS = "delivered-quantity" as const;

/** الدفعات المقدمة تُحفظ كالتزام (liability) لا كإيراد محقق. */
export const ADVANCE_PAYMENTS_ARE_LIABILITY = true as const;

/** التكلفة المجهولة NULL — يُمنع تحويلها إلى صفر أو ربح محقق. */
export const UNKNOWN_COST_IS_NULL = true as const;
export const UNKNOWN_COST_NEVER_ZERO = true as const;

/** لا يُعرض ربح نهائي عندما تكون أي تكلفة داخلة NULL. */
export const FINAL_PROFIT_REQUIRES_KNOWN_COST = true as const;

/** الكوبونات والتكاليف المشتركة تُوزَّع بأساس حسابي موثق (largest-remainder). */
export const SHARED_COST_ALLOCATION = "largest-remainder" as const;

// ─────────────────────────────────────────────────────────────
// 5) FIN-TRANSFER
//    إثبات التحويل لا يعني اعتماد الدفع.
//    الاعتماد بواسطة صاحب الصلاحية.
//    منع تكرار رقم الحوالة ضمن (مزود الدفع + الحساب).
//    المبالغ الزائدة التزام مالي للعميل.
//    كل اعتماد/تعديل/استرداد في سجل التدقيق.
// ─────────────────────────────────────────────────────────────
export type TransferState =
  | "submitted" // رُفع إثبات — ليس دفعة
  | "under-review" // قيد المراجعة
  | "approved" // اعتمده صاحب الصلاحية — يصبح دفعة
  | "rejected"
  | "reversed";

/** إثبات التحويل ≠ اعتماد الدفع. الحالة الابتدائية submitted ليست مدفوعة. */
export const TRANSFER_PROOF_IS_NOT_PAYMENT = true as const;
export const TRANSFER_INITIAL_STATE: TransferState = "submitted";
/** الحالات التي تُعد دفعة معتمدة فعلاً. */
export const TRANSFER_PAID_STATES: readonly TransferState[] = [
  "approved",
] as const;

export const TRANSFER_APPROVAL_PERMISSION =
  "transfer.approve" as const;

/** منع التكرار ضمن نطاق (provider_id + account_id). */
export type TransferUniquenessScope = "provider-account-reference";
export const TRANSFER_UNIQUENESS_SCOPE: TransferUniquenessScope =
  "provider-account-reference";

/** المبلغ الزائد التزام مالي للعميل (credit)، لا إيراد. */
export const EXCESS_RECEIPT_IS_CUSTOMER_LIABILITY = true as const;

/** كل الأفعال المالية تُسجَّل تدقيقياً بلا استثناء. */
export const AUDIT_ALL_FINANCIAL_ACTIONS = true as const;
export type AuditedFinancialAction =
  | "transfer.approve"
  | "transfer.reject"
  | "transfer.reverse"
  | "payment.adjust"
  | "refund.issue"
  | "refund.alt-currency.approve"
  | "invoice.zero.authorize"
  | "invoice.approve"
  | "invoice.void";

/** تحديد الصلاحية المطلوبة لكل فعل مالي. */
export const FINANCIAL_PERMISSIONS: Record<AuditedFinancialAction, string> = {
  "transfer.approve": "transfer.approve",
  "transfer.reject": "transfer.review",
  "transfer.reverse": "transfer.reverse",
  "payment.adjust": "payment.adjust",
  "refund.issue": "refund.issue",
  "refund.alt-currency.approve": "refund.alt-currency.approve",
  "invoice.zero.authorize": "invoice.zero.authorize",
  "invoice.approve": "invoice.approve",
  "invoice.void": "invoice.void",
};

// ─────────────────────────────────────────────────────────────
// تجميع السياسة ككائن واحد مُجمَّد للتسليم إلى المحرك المحاسبي.
// ─────────────────────────────────────────────────────────────
export const FINANCIAL_POLICY = Object.freeze({
  id: FINANCIAL_POLICY_ID,
  currencies: OPERATING_CURRENCIES,
  discount: {
    order: DISCOUNT_ORDER,
    rounding: DISCOUNT_ROUNDING,
    exemptFeeClasses: DISCOUNT_EXEMPT_FEE_CLASSES,
    invoiceBase: INVOICE_DISCOUNT_BASE,
    allocationLockedAt: DISCOUNT_ALLOCATION_LOCKED_AT,
  },
  zeroValue: {
    allowed: ZERO_VALUE_ALLOWED,
    permission: ZERO_VALUE_REQUIRED_PERMISSION,
    paymentForbidden: ZERO_TOTAL_PAYMENT_FORBIDDEN,
    feeRefundSeparate: FEE_REFUND_SEPARATE_FROM_PRODUCTS,
  },
  fx: {
    mixedSummationAllowed: MIXED_CURRENCY_SUMMATION_ALLOWED,
    source: FX_RATE_SOURCE,
    mustFreeze: FX_RATE_MUST_BE_FROZEN,
    refundDefault: REFUND_CURRENCY_DEFAULT,
    altCurrencyRequiresApproval: REFUND_ALT_CURRENCY_REQUIRES_APPROVAL,
  },
  recognition: {
    event: REVENUE_RECOGNITION_EVENT,
    basis: RECOGNITION_BASIS,
    advanceIsLiability: ADVANCE_PAYMENTS_ARE_LIABILITY,
    unknownCostIsNull: UNKNOWN_COST_IS_NULL,
    finalProfitRequiresKnownCost: FINAL_PROFIT_REQUIRES_KNOWN_COST,
    sharedCostAllocation: SHARED_COST_ALLOCATION,
  },
  transfer: {
    proofIsNotPayment: TRANSFER_PROOF_IS_NOT_PAYMENT,
    approvalPermission: TRANSFER_APPROVAL_PERMISSION,
    uniquenessScope: TRANSFER_UNIQUENESS_SCOPE,
    excessIsLiability: EXCESS_RECEIPT_IS_CUSTOMER_LIABILITY,
    auditAll: AUDIT_ALL_FINANCIAL_ACTIONS,
  },
});
