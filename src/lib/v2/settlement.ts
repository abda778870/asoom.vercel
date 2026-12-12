/**
 * P09 — المطابقة والتكلفة والتسويات (B14–B17).
 *
 *  - B14: فاتورة مورد ومطابقة وتوزيع كوبون/مصاريف، مجموع توزيعات مطابق،
 *         ولا ازدواج مصروف.
 *  - B15: مردود جزئي بسعر العميل الصافي (20 مع خصم 10% ⇒ 18 للقطعة).
 *  - B16: لا تكرار استرداد (متزامن/retry) وقيد فريد، وسجل مستقل لكل التزام.
 *  - B17: محفظة عملات بحركات وموافقة، دفتر متوازن بلا تعديل رقم الرصيد مباشرة.
 *
 * طبقة نطاق خالصة، مبنية على exact-money وfinancial-policy (POLICY-002).
 */
import {
  type ExactMoney,
  MoneyError,
  money,
  units,
  sumMoney,
  allocateLargestRemainder,
} from "./exact-money";
import {
  currencyExponent,
  MIXED_CURRENCY_SUMMATION_ALLOWED,
} from "./financial-policy";

// ─────────────────────────────────────────────────────────────
// B14 — supplier invoice matching and allocation
// ─────────────────────────────────────────────────────────────

export type SupplierInvoice = {
  id: string;
  currency: string;
  /** الإجمالي على فاتورة المورد (كما وصلت). */
  invoiceTotal: ExactMoney;
  /** بنود المورد: مفتاح فريد + مبلغ البند. */
  lines: readonly { lineId: string; amount: ExactMoney }[];
  /** كوبون مطبّق على فاتورة المورد (اختياري). */
  coupon?: ExactMoney;
};

export type MatchResult = {
  /** الفرق بين مجموع البنود وإجمالي الفاتورة. */
  difference: ExactMoney;
  matched: boolean;
  /** توزيع الكوبون على البنود (largest-remainder). */
  couponAllocation?: { key: string; minor: string }[];
  /** توزيع إجمالي البنود بعد الكوبون. */
  allocatedTotal: ExactMoney;
};

/**
 * يطابق فاتورة مورد: مجموع البنود + الكوبون يجب أن يساوي الإجمالي
 * حتى وحدة النقد. الفرق يُعرض ولا يُخفى، ولا يُصحّح تلقائياً.
 */
export function matchSupplierInvoice(inv: SupplierInvoice): MatchResult {
  const code = inv.currency;
  currencyExponent(code);
  if (inv.lines.length === 0) throw new MoneyError("NO_LINES");
  const seen = new Set<string>();
  for (const l of inv.lines) {
    if (!l.lineId || seen.has(l.lineId)) throw new MoneyError("DUPLICATE_LINE");
    seen.add(l.lineId);
    if (l.amount.currency !== code) throw new MoneyError("MIXED_CURRENCIES");
  }
  const lineSum = sumMoney(
    inv.lines.map((l) => l.amount),
    code,
  );
  const couponMinor = inv.coupon ? units(inv.coupon.minor) : BigInt(0);
  if (inv.coupon && inv.coupon.currency !== code)
    throw new MoneyError("MIXED_CURRENCIES");

  const computedTotal = money(code, units(lineSum.minor) - couponMinor);
  const diff = units(inv.invoiceTotal.minor) - units(computedTotal.minor);

  let couponAllocation: { key: string; minor: string }[] | undefined;
  if (couponMinor > BigInt(0)) {
    couponAllocation = allocateLargestRemainder(
      couponMinor.toString(),
      inv.lines.map((l) => ({ key: l.lineId, weight: l.amount.minor })),
    );
  }

  return {
    difference: money(code, diff < BigInt(0) ? -diff : diff),
    matched: diff === BigInt(0),
    couponAllocation,
    allocatedTotal: computedTotal,
  };
}

/**
 * توزيع التكاليف المشتركة (شحن/رسوم) على البنود بأساس حسابي موثق
 * (largest-remainder بمفتاح دائم)، ويمنع ازدواج مصروف بنفس المفتاح.
 */
export function allocateSharedCost(input: {
  amount: ExactMoney;
  basis: readonly { key: string; weight: string }[];
  alreadyAllocatedKeys: readonly string[];
}): { key: string; minor: string }[] {
  const dupes = input.basis.filter((b) =>
    input.alreadyAllocatedKeys.includes(b.key),
  );
  if (dupes.length > 0) throw new MoneyError("DOUBLE_EXPENSE");
  if (MIXED_CURRENCY_SUMMATION_ALLOWED)
    throw new MoneyError("POLICY_VIOLATION");
  return allocateLargestRemainder(input.amount.minor, input.basis);
}

// ─────────────────────────────────────────────────────────────
// B15 — partial return at the customer's net price
// ─────────────────────────────────────────────────────────────

/**
 * مردود جزئي بسعر العميل الصافي بعد الخصم.
 * مثال B15: سعر 20 مع خصم 10% ⇒ الصافي 18 لكل قطعة.
 */
export function returnValueAtNetPrice(input: {
  currency: string;
  /** السعر الإجمالي قبل خصم العميل. */
  grossUnitPrice: ExactMoney;
  /** خصم العميل المطبق على البند (كنسبة). */
  customerDiscountBasisPoints: number;
  returnedQuantity: number;
  totalQuantity: number;
}): {
  netUnitPrice: ExactMoney;
  returnedAmount: ExactMoney;
} {
  const code = input.currency;
  currencyExponent(code);
  if (
    !Number.isSafeInteger(input.returnedQuantity) ||
    input.returnedQuantity < 0 ||
    input.returnedQuantity > input.totalQuantity ||
    !Number.isSafeInteger(input.totalQuantity) ||
    input.totalQuantity < 1
  )
    throw new MoneyError("INVALID_RETURN_QUANTITY");
  if (
    !Number.isSafeInteger(input.customerDiscountBasisPoints) ||
    input.customerDiscountBasisPoints < 0 ||
    input.customerDiscountBasisPoints > 10000
  )
    throw new MoneyError("INVALID_DISCOUNT");

  const gross = units(input.grossUnitPrice.minor);
  // الصافي للوحدة = gross * (1 - bp/10000)، HALF_UP
  const bp = BigInt(input.customerDiscountBasisPoints);
  const netUnit =
    (gross * (BigInt(10000) - bp) * BigInt(2) + BigInt(10000)) /
    (BigInt(10000) * BigInt(2));
  const netUnitPrice = money(code, netUnit);
  const returned = money(code, netUnit * BigInt(input.returnedQuantity));
  return { netUnitPrice, returnedAmount: returned };
}

// ─────────────────────────────────────────────────────────────
// B16 — no duplicate refunds (idempotent, unique constraint)
// ─────────────────────────────────────────────────────────────

export type RefundObligation = {
  id: string;
  /** نطاق الالتزام: مردود للعميل أو مستحق للمورد — منفصلان. */
  side: "customer" | "supplier";
  /** مفتاح فريد للالتزام يمنع التكرار. */
  obligationKey: string;
  amount: ExactMoney;
  state: "pending" | "settled" | "reversed";
};

/**
 * يسجّل التزام استرداد مرة واحدة فقط. إعادة المحاولة بنفس المفتاح
 * تُرجع نفس الالتزام بدلاً من إنشاء ثانٍ.
 */
export class RefundRegistry {
  private readonly byKey = new Map<string, RefundObligation>();

  private composite(side: string, key: string) {
    return `${side}\u0000${key}`;
  }

  register(input: {
    id: string;
    side: "customer" | "supplier";
    obligationKey: string;
    amount: ExactMoney;
  }): { obligation: RefundObligation; created: boolean } {
    currencyExponent(input.amount.currency);
    if (!input.obligationKey || input.obligationKey.length > 200)
      throw new MoneyError("INVALID_OBLIGATION_KEY");
    if (units(input.amount.minor) < BigInt(0))
      throw new MoneyError("NEGATIVE_AMOUNT");
    const k = this.composite(input.side, input.obligationKey);
    const existing = this.byKey.get(k);
    if (existing) return { obligation: { ...existing }, created: false };
    const o: RefundObligation = {
      id: input.id,
      side: input.side,
      obligationKey: input.obligationKey,
      amount: input.amount,
      state: "pending",
    };
    this.byKey.set(k, o);
    return { obligation: { ...o }, created: true };
  }

  settle(id: string): RefundObligation {
    for (const [k, o] of this.byKey) {
      if (o.id === id) {
        if (o.state !== "pending") throw new MoneyError("NOT_PENDING");
        const next = { ...o, state: "settled" as const };
        this.byKey.set(k, next);
        return { ...next };
      }
    }
    throw new MoneyError("OBLIGATION_NOT_FOUND");
  }

  all(): RefundObligation[] {
    return [...this.byKey.values()].map((o) => ({ ...o }));
  }
}

// ─────────────────────────────────────────────────────────────
// B17 — currency wallet with movements and approval
// ─────────────────────────────────────────────────────────────

export type WalletMovement =
  | { kind: "deposit"; amount: ExactMoney }
  | { kind: "withdrawal"; amount: ExactMoney }
  | { kind: "refund"; amount: ExactMoney };

/**
 * محفظة عملة واحدة. تحديث الرصيد يتم حصراً عبر الحركات، ولا يُسمح
 * بتعديل الرقم مباشرة. السحب يتطلب موافقة صريحة.
 */
export class CurrencyWallet {
  private balanceMinor: bigint;
  private readonly movements: { seq: number; m: WalletMovement; at: string }[] =
    [];
  private seq = 0;

  constructor(
    readonly currency: string,
    opening: ExactMoney = money(currency, BigInt(0)),
  ) {
    currencyExponent(currency);
    if (opening.currency !== currency) throw new MoneyError("MIXED_CURRENCIES");
    this.balanceMinor = units(opening.minor);
  }

  private apply(m: WalletMovement, at: string, sign: 1 | -1) {
    if (m.amount.currency !== this.currency)
      throw new MoneyError("MIXED_CURRENCIES");
    const amt = units(m.amount.minor);
    if (amt <= BigInt(0)) throw new MoneyError("INVALID_AMOUNT");
    const next = this.balanceMinor + BigInt(sign) * amt;
    if (next < BigInt(0)) throw new MoneyError("INSUFFICIENT_FUNDS");
    this.balanceMinor = next;
    this.movements.push({ seq: ++this.seq, m, at });
  }

  deposit(amount: ExactMoney, at: string) {
    this.apply({ kind: "deposit", amount }, at, 1);
    return this.balance();
  }

  refundIn(amount: ExactMoney, at: string) {
    this.apply({ kind: "refund", amount }, at, 1);
    return this.balance();
  }

  /** سحب يتطلب موافقة صريحة من صاحب صلاحية. */
  withdraw(input: {
    amount: ExactMoney;
    at: string;
    approval: { by: string; permission: string };
  }) {
    if (input.approval.permission !== "wallet.withdraw.approve")
      throw new MoneyError("WITHDRAWAL_APPROVAL_REQUIRED");
    if (!input.approval.by) throw new MoneyError("WITHDRAWAL_APPROVAL_REQUIRED");
    this.apply({ kind: "withdrawal", amount: input.amount }, input.at, -1);
    return this.balance();
  }

  balance(): ExactMoney {
    return money(this.currency, this.balanceMinor);
  }

  ledger(): readonly { seq: number; kind: string; amount: string; at: string }[] {
    return this.movements.map((x) => ({
      seq: x.seq,
      kind: x.m.kind,
      amount: x.m.amount.minor,
      at: x.at,
    }));
  }

  /** يدقق أن مجموع الحركات equals الرصيد. */
  reconcile(): { balanced: boolean; computed: ExactMoney } {
    let n = BigInt(0);
    for (const x of this.movements) {
      const amt = units(x.m.amount.minor);
      n += x.m.kind === "withdrawal" ? -amt : amt;
    }
    return {
      balanced: n === this.balanceMinor,
      computed: money(this.currency, n),
    };
  }
}
