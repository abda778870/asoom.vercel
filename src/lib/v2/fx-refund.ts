/**
 * P06 — محرك صرف العملات والاسترداد.
 * يطبّق ASOOM-V2-FINANCIAL-POLICY-002 §3 (FIN-FX) و§2 (FIN-ZERO-FEES).
 *
 * - لا جمع لعمولات مختلفة العملات.
 * - سعر صرف يدوي معتمد فقط، يُجمَّد (سعر، اتجاه، مصدر، زمن).
 * - الاسترداد بعملة الفاتورة افتراضاً، أو بديلة بموافقة موثقة.
 * - استرداد الرسوم منفصل عن استرداد المنتجات.
 */
import {
  type ExactMoney,
  type FxSnapshot,
  MoneyError,
  money,
  units,
  convertWithSnapshot,
  assertMoney,
  assertInstant,
} from "./exact-money";
import {
  FX_RATE_MUST_BE_FROZEN,
  FX_RATE_SOURCE,
  REFUND_ALT_CURRENCY_REQUIRES_APPROVAL,
  REFUND_ALT_CURRENCY_APPROVAL_PERMISSION,
  REFUND_CURRENCY_DEFAULT,
  FEE_REFUND_SEPARATE_FROM_PRODUCTS,
  ZERO_VALUE_REQUIRED_REASON_MIN_LENGTH,
  ZERO_VALUE_REQUIRED_REASON_MAX_LENGTH,
  currencyExponent,
} from "./financial-policy";

export type ApprovedFx = FxSnapshot & {
  /** يجب أن يكون المصدر يدوياً معتمداً. */
  approvedBy: string;
  approvalRef: string;
};

/**
 * يتحقق من أن لقطة الصرف معتمدة يدوياً ومجمّدة قبل أي تحويل.
 */
export function assertApprovedFx(fx: ApprovedFx) {
  if (FX_RATE_SOURCE !== "manual-approved")
    throw new MoneyError("POLICY_VIOLATION_FX_SOURCE");
  if (!FX_RATE_MUST_BE_FROZEN)
    throw new MoneyError("POLICY_VIOLATION_FX_FREEZE");
  assertInstant(fx.observedAt);
  if (!fx.approvedBy || !fx.approvalRef)
    throw new MoneyError("FX_NOT_APPROVED");
  if (fx.source !== FX_RATE_SOURCE && fx.source.length > 0) {
    // source نص حر لكن يجب ألا يدّعي مزوداً آلياً
    if (/auto|provider:.*live|api/i.test(fx.source))
      throw new MoneyError("FX_AUTO_SOURCE_FORBIDDEN");
  }
  currencyExponent(fx.from);
  currencyExponent(fx.to);
  return true;
}

/**
 * تحويل مبلغ بعملة معتمدة إلى أخرى، باستخدام لقطة صرف معتمدة مجمّدة.
 * لا يجمع عملات؛ العملية فردية على مبلغ واحد.
 */
export function convertApproved(value: ExactMoney, fx: ApprovedFx) {
  assertApprovedFx(fx);
  if (value.currency !== fx.from)
    throw new MoneyError("FX_FROM_MISMATCH");
  return convertWithSnapshot(value, fx);
}

export type RefundRequest = {
  invoiceCurrency: string;
  /** مبلغ المنتجات الصافي المعتمد. */
  productNet: ExactMoney;
  /** الكمية المستردة. */
  refundedQuantity: number;
  /** الكمية الإجمالية للبند. */
  totalQuantity: number;
  /** الرسوم المدفوعة (قابلة للاسترداد مستقلاً). */
  fees: ExactMoney;
  /** هل تُسترد الرسوم؟ */
  refundFees: boolean;
  /** العملة المطلوبة للاسترداد (افتراضياً عملة الفاتورة). */
  requestedCurrency?: string;
  /** لقطة صرف معتمدة — مطلوبة فقط عند العملة البديلة. */
  fx?: ApprovedFx;
  /** موافقة موثقة على العملة البديلة. */
  altCurrencyApproval?: { permission: string; by: string; at: string };
};

export type RefundResult = {
  productRefund: ExactMoney;
  feeRefund: ExactMoney;
  totalRefund: ExactMoney;
  currency: string;
  /** إن حُوِّل، اللقطة الأصلية المجمّدة. */
  fxSnapshot?: FxSnapshot;
};

/**
 * يحسب استرداداً جزئياً/كاملاً وفق سياسة الاسترداد:
 * - المنتجات تُسترد بنسبة الكمية من الصافي المعتمد.
 * - الرسوم منفصلة تماماً.
 * - العملة الافتراضية = عملة الفاتورة.
 */
export function computeRefund(input: RefundRequest): RefundResult {
  const code = input.invoiceCurrency;
  currencyExponent(code);
  if (input.productNet.currency !== code || input.fees.currency !== code)
    throw new MoneyError("MIXED_CURRENCIES");
  if (
    !Number.isSafeInteger(input.refundedQuantity) ||
    input.refundedQuantity < 0 ||
    input.refundedQuantity > input.totalQuantity ||
    !Number.isSafeInteger(input.totalQuantity) ||
    input.totalQuantity < 1
  )
    throw new MoneyError("INVALID_REFUND_QUANTITY");

  const net = units(input.productNet.minor);
  const rq = BigInt(input.refundedQuantity);
  const tq = BigInt(input.totalQuantity);
  const productMinor =
    rq === tq ? net : (net * rq * BigInt(2) + tq) / (tq * BigInt(2));
  const productRefund = money(code, productMinor);

  let feeRefund = money(code, BigInt(0));
  if (input.refundFees) {
    if (!FEE_REFUND_SEPARATE_FROM_PRODUCTS)
      throw new MoneyError("POLICY_VIOLATION_FEE_REFUND");
    feeRefund = money(code, units(input.fees.minor));
  }

  const total = money(
    code,
    units(productRefund.minor) + units(feeRefund.minor),
  );

  // تحديد عملة الاسترداد
  const targetCurrency = input.requestedCurrency ?? code;
  if (REFUND_CURRENCY_DEFAULT === "invoice-currency" && targetCurrency === code) {
    return {
      productRefund,
      feeRefund,
      totalRefund: total,
      currency: code,
    };
  }
  if (targetCurrency === code) {
    return { productRefund, feeRefund, totalRefund: total, currency: code };
  }
  // عملة بديلة
  if (!REFUND_ALT_CURRENCY_REQUIRES_APPROVAL)
    throw new MoneyError("POLICY_VIOLATION_ALT_REFUND");
  if (!input.altCurrencyApproval)
    throw new MoneyError("ALT_CURRENCY_APPROVAL_REQUIRED");
  if (
    input.altCurrencyApproval.permission !==
    REFUND_ALT_CURRENCY_APPROVAL_PERMISSION
  )
    throw new MoneyError("ALT_CURRENCY_APPROVAL_SCOPE");
  if (!input.fx) throw new MoneyError("FX_SNAPSHOT_REQUIRED");
  if (input.fx.to !== targetCurrency)
    throw new MoneyError("FX_TARGET_MISMATCH");

  const productConv = convertApproved(productRefund, input.fx);
  const feeConv = convertApproved(feeRefund, input.fx);
  const totalConv = money(
    targetCurrency,
    units(productConv.money.minor) + units(feeConv.money.minor),
  );
  return {
    productRefund: productConv.money,
    feeRefund: feeConv.money,
    totalRefund: totalConv,
    currency: targetCurrency,
    fxSnapshot: productConv.snapshot,
  };
}

/**
 * التحقق من سبب موثق للفاتورة/البند الصفري.
 * الصفرية مسموحة لكن تتطلب سبباً وموافقة إدارية.
 */
export function validateZeroValueAuthorization(input: {
  reason: string;
  permission: string;
}): true {
  const r = input.reason?.trim() ?? "";
  if (
    r.length < ZERO_VALUE_REQUIRED_REASON_MIN_LENGTH ||
    r.length > ZERO_VALUE_REQUIRED_REASON_MAX_LENGTH
  )
    throw new MoneyError("ZERO_VALUE_REASON_REQUIRED");
  if (input.permission !== "invoice.zero.authorize")
    throw new MoneyError("ZERO_VALUE_PERMISSION_REQUIRED");
  return true;
}
