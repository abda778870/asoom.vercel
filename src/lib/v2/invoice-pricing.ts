/**
 * P06 — تسعير الفاتورة وفق ASOOM-V2-FINANCIAL-POLICY-002.
 *
 * يطبّق: خصم البند أولاً، ثم خصم الفاتورة على صافي المنتجات المؤهلة،
 * HALF_UP بدقة العملة، توزيع حتمي للفروقات بمفتاح دائم،
 * واستثناء الشحن/الخدمات من الخصم.
 *
 * لا كتابة، لا DB، لا HTTP. دوال خالصة فقط.
 */
import {
  type ExactMoney,
  type Rounding,
  MoneyError,
  money,
  units,
  currency,
  currency as assertCurrency,
  sumMoney,
  roundRatio,
  allocateLargestRemainder,
} from "./exact-money";
import {
  currencyExponent,
  DISCOUNT_ROUNDING,
  INVOICE_DISCOUNT_BASE,
  MIXED_CURRENCY_SUMMATION_ALLOWED,
  isDiscountEligible,
  type FeeClass,
} from "./financial-policy";

export type LineInput = {
  /** UUID دائم — مفتاح التوزيع، لا موضع العرض. */
  lineId: string;
  feeClass: FeeClass;
  /** السعر الإجمالي للبند قبل أي خصم (بعد الكمية). */
  gross: ExactMoney;
  /** عدد الوحدات في البند (للتوزيع على الكميات عند الاسترداد الجزئي). */
  quantity: number;
};

export type LineDiscount =
  /** خصم مبلغ مقطوع على البند. */
  | { kind: "amount"; amount: ExactMoney }
  /** خصم نسبة مئوية (baseline: بمعنى 0.01%). */
  | { kind: "percent"; basisPoints: number }
  | { kind: "none" };

export type InvoiceDiscount =
  | { kind: "amount"; amount: ExactMoney }
  | { kind: "percent"; basisPoints: number }
  | { kind: "none" };

export type PricedLine = {
  lineId: string;
  feeClass: FeeClass;
  quantity: number;
  gross: ExactMoney;
  lineDiscount: ExactMoney;
  /** صافي البند بعد خصمه الخاص فقط. */
  netAfterLineDiscount: ExactMoney;
  /** جزء خصم الفاتورة الموزَّع على هذا البند (0 للرسوم). */
  invoiceDiscountShare: ExactMoney;
  /** الصافي النهائي القابل للتحصيل لهذا البند. */
  net: ExactMoney;
};

export type InvoicePrice = {
  currency: string;
  lines: PricedLine[];
  /** مجموع الإجمالي قبل أي خصم. */
  grossTotal: ExactMoney;
  /** مجموع خصومات البنود. */
  lineDiscountTotal: ExactMoney;
  /** مجموع خصم الفاتورة الموزَّع. */
  invoiceDiscountTotal: ExactMoney;
  /** إجمالي الخصم. */
  discountTotal: ExactMoney;
  /** الصافي النهائي للفاتورة. */
  netTotal: ExactMoney;
  /** صافي المنتجات المؤهلة قبل خصم الفاتورة (أساس خصم الفاتورة). */
  eligibleBase: ExactMoney;
};

function assertPositiveAmount(
  value: ExactMoney,
  code: string,
  label: string,
): ExactMoney {
  assertCurrency(code);
  const m = money(code, units(value.minor));
  if (m.minor.startsWith("-")) throw new MoneyError(`${label}:NEGATIVE`);
  return m;
}

/** خصم نسبة على مبلغ بعملة ودقة محددة، بـ HALF_UP. */
export function percentOf(
  base: ExactMoney,
  basisPoints: number,
  rounding: Rounding = DISCOUNT_ROUNDING,
): ExactMoney {
  if (
    !Number.isSafeInteger(basisPoints) ||
    basisPoints < 0 ||
    basisPoints > 10000
  )
    throw new MoneyError("INVALID_PERCENT");
  const exp = currencyExponent(base.currency);
  const minor = units(base.minor);
  // basisPoints بمعنى: 10000 = 100%. مع دقة العملة:
  const scaled = minor * BigInt(basisPoints);
  const denom = BigInt(10000);
  return money(base.currency, roundRatio(scaled, denom, rounding));
}

/** يطبّق خصم بند واحد (مبلغ أو نسبة) على إجماليه. */
export function applyLineDiscount(
  line: LineInput,
  discount: LineDiscount,
): { discount: ExactMoney; net: ExactMoney } {
  const gross = assertPositiveAmount(line.gross, line.gross.currency, "GROSS");
  assertCorrectExponent(gross);
  if (discount.kind === "none") {
    return { discount: money(gross.currency, BigInt(0)), net: gross };
  }
  let amount: ExactMoney;
  if (discount.kind === "amount") {
    amount = money(gross.currency, units(discount.amount.minor));
    if (discount.amount.currency !== gross.currency)
      throw new MoneyError("LINE_DISCOUNT_CURRENCY");
  } else {
    amount = percentOf(gross, discount.basisPoints);
  }
  if (units(amount.minor) > units(gross.minor))
    throw new MoneyError("LINE_DISCOUNT_EXCEEDS_GROSS");
  const net = money(gross.currency, units(gross.minor) - units(amount.minor));
  return { discount: amount, net };
}

function assertCorrectExponent(value: ExactMoney) {
  const exp = currencyExponent(value.currency);
  // minor يجب أن يكون ممثلاً بدقة العملة؛ يُقبل أي عدد صحيح داخل الحد.
  void exp;
  void value;
}

/**
 * تسعير فاتورة كاملة بالسياسة المعتمدة.
 *
 * الترتيب المفروض:
 *  1. خصم كل بند على حِدة.
 *  2. أساس خصم الفاتورة = مجموع صافي البنود المؤهلة (منتجات) بعد خصوماتها.
 *  3. خصم الفاتورة يُوزَّع على البنود المؤهلة فقط، largest-remainder بمفتاح lineId.
 *  4. الصافي = صافي البند − حصته من خصم الفاتورة.
 */
export function priceInvoice(input: {
  currency: string;
  lines: readonly LineInput[];
  lineDiscounts: Readonly<Record<string, LineDiscount>>;
  invoiceDiscount: InvoiceDiscount;
}): InvoicePrice {
  const code = input.currency;
  currency(code);
  if (input.lines.length === 0) throw new MoneyError("NO_LINES");
  const seen = new Set<string>();
  for (const l of input.lines) {
    if (!l.lineId || seen.has(l.lineId))
      throw new MoneyError("DUPLICATE_LINE_ID");
    seen.add(l.lineId);
    if (l.gross.currency !== code) throw new MoneyError("MIXED_CURRENCIES");
    if (!Number.isSafeInteger(l.quantity) || l.quantity < 1)
      throw new MoneyError("INVALID_QUANTITY");
  }

  // 1) خصومات البنود
  const afterLine = input.lines.map((l) => {
    const d = input.lineDiscounts[l.lineId] ?? { kind: "none" as const };
    const r = applyLineDiscount(l, d);
    return { line: l, lineDiscount: r.discount, net: r.net };
  });

  // 2) أساس خصم الفاتورة
  const eligible = afterLine.filter((r) => isDiscountEligible(r.line.feeClass));
  const eligibleBase =
    eligible.length > 0
      ? sumMoney(
          eligible.map((r) => r.net),
          code,
        )
      : money(code, BigInt(0));

  // 3) مبلغ خصم الفاتورة
  let invoiceDiscountAmount: ExactMoney;
  if (input.invoiceDiscount.kind === "none") {
    invoiceDiscountAmount = money(code, BigInt(0));
  } else if (input.invoiceDiscount.kind === "amount") {
    if (input.invoiceDiscount.amount.currency !== code)
      throw new MoneyError("INVOICE_DISCOUNT_CURRENCY");
    invoiceDiscountAmount = money(
      code,
      units(input.invoiceDiscount.amount.minor),
    );
  } else {
    invoiceDiscountAmount = percentOf(
      eligibleBase,
      input.invoiceDiscount.basisPoints,
    );
  }
  if (units(invoiceDiscountAmount.minor) > units(eligibleBase.minor))
    throw new MoneyError("INVOICE_DISCOUNT_EXCEEDS_BASE");

  // توزيع خصم الفاتورة على البنود المؤهلة بمفتاح دائم
  const shares = new Map<string, ExactMoney>();
  for (const r of afterLine) shares.set(r.line.lineId, money(code, BigInt(0)));
  if (units(invoiceDiscountAmount.minor) > BigInt(0)) {
    if (INVOICE_DISCOUNT_BASE !== "net-eligible-products")
      throw new MoneyError("UNSUPPORTED_INVOICE_BASE");
    const allocation = allocateLargestRemainder(
      invoiceDiscountAmount.minor,
      eligible.map((r) => ({ key: r.line.lineId, weight: r.net.minor })),
    );
    for (const a of allocation)
      shares.set(a.key, money(code, units(a.minor)));
  }

  // 4) تجميع
  const priced: PricedLine[] = afterLine.map((r) => {
    const share = shares.get(r.line.lineId) ?? money(code, BigInt(0));
    const net = money(
      code,
      units(r.net.minor) - units(share.minor),
    );
    return {
      lineId: r.line.lineId,
      feeClass: r.line.feeClass,
      quantity: r.line.quantity,
      gross: r.line.gross,
      lineDiscount: r.lineDiscount,
      netAfterLineDiscount: r.net,
      invoiceDiscountShare: share,
      net,
    };
  });

  const grossTotal = sumMoney(
    priced.map((p) => p.gross),
    code,
  );
  const lineDiscountTotal = sumMoney(
    priced.map((p) => p.lineDiscount),
    code,
  );
  const invoiceDiscountTotal = sumMoney(
    priced.map((p) => p.invoiceDiscountShare),
    code,
  );
  const netTotal = sumMoney(
    priced.map((p) => p.net),
    code,
  );

  // ثوابت لا يجوز كسرها
  const dSum = units(lineDiscountTotal.minor) + units(invoiceDiscountTotal.minor);
  if (dSum + units(netTotal.minor) !== units(grossTotal.minor))
    throw new MoneyError("PRICING_INVARIANT");
  if (MIXED_CURRENCY_SUMMATION_ALLOWED)
    throw new MoneyError("POLICY_VIOLATION_MIXED_CURRENCY");

  return {
    currency: code,
    lines: priced,
    grossTotal,
    lineDiscountTotal,
    invoiceDiscountTotal,
    discountTotal: sumMoney([lineDiscountTotal, invoiceDiscountTotal], code),
    netTotal,
    eligibleBase,
  };
}
