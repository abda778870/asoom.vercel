/** Prospective suggestions only. Decimal strings and integer arithmetic; never mutates an invoice. */
export type PricingPolicy = {
  currency: "SAR" | "USD" | "YER";
  method: "markup" | "margin";
  profitBps: number;
  shipping: string;
  fee: string;
  minimumProfit: string;
  roundTo: string;
  rates: Record<string, string>;
};
export const starterPolicy: PricingPolicy = {
  currency: "SAR",
  method: "markup",
  profitBps: 2000,
  shipping: "0",
  fee: "0",
  minimumProfit: "0",
  roundTo: "0.01",
  rates: { SAR: "1" },
};
export function decimalUnits(value: string, digits: number): bigint {
  if (typeof value !== "string" || !/^\d{1,10}(?:\.\d{1,6})?$/.test(value))
    throw Error("INVALID_DECIMAL");
  const [whole, fraction = ""] = value.split(".");
  if (fraction.slice(digits).replace(/0/g, ""))
    throw Error("DECIMAL_PRECISION");
  return (
    BigInt(whole) * BigInt(10) ** BigInt(digits) +
    BigInt(fraction.padEnd(digits, "0").slice(0, digits) || "0")
  );
}
export function decimalString(value: bigint, digits: number) {
  const s = value.toString().padStart(digits + 1, "0");
  return digits ? s.slice(0, -digits) + "." + s.slice(-digits) : s;
}
export const exponent = (currency: string) => (currency === "YER" ? 0 : 2);
const divide = (n: bigint, d: bigint) => (n + d / BigInt(2)) / d;
export function validatePricingPolicy(input: unknown): PricingPolicy {
  if (!input || typeof input !== "object")
    throw Error("PRICING_POLICY_REQUIRED");
  const p = input as PricingPolicy;
  if (
    !["SAR", "USD", "YER"].includes(p.currency) ||
    !["markup", "margin"].includes(p.method) ||
    !Number.isInteger(p.profitBps) ||
    p.profitBps < 0 ||
    p.profitBps > (p.method === "margin" ? 9500 : 100000)
  )
    throw Error("INVALID_PRICING_POLICY");
  const digits = exponent(p.currency);
  for (const key of ["shipping", "fee", "minimumProfit", "roundTo"] as const)
    decimalUnits(p[key], digits);
  if (decimalUnits(p.roundTo, digits) <= BigInt(0))
    throw Error("ROUNDING_MUST_BE_POSITIVE");
  if (!p.rates || typeof p.rates !== "object" || Array.isArray(p.rates))
    throw Error("EXCHANGE_RATE_REQUIRED");
  const rates: Record<string, string> = {};
  for (const [currency, rate] of Object.entries(p.rates)) {
    if (
      !["SAR", "USD", "YER", "AED", "EUR", "GBP"].includes(currency) ||
      decimalUnits(rate, 6) <= BigInt(0)
    )
      throw Error("INVALID_EXCHANGE_RATE");
    rates[currency] = rate;
  }
  if (
    rates[p.currency] &&
    decimalUnits(rates[p.currency], 6) !== BigInt(1000000)
  )
    throw Error("SELF_EXCHANGE_RATE_MUST_BE_ONE");
  rates[p.currency] = "1";
  return {
    currency: p.currency,
    method: p.method,
    profitBps: p.profitBps,
    shipping: p.shipping,
    fee: p.fee,
    minimumProfit: p.minimumProfit,
    roundTo: p.roundTo,
    rates,
  };
}
export function suggestSale(
  policy: PricingPolicy,
  amount: string,
  currency: string,
) {
  const p = validatePricingPolicy(policy);
  if (!p.rates[currency]) throw Error("EXCHANGE_RATE_MISSING");
  const source = decimalUnits(amount, exponent(currency));
  if (source <= BigInt(0)) throw Error("POSITIVE_REFERENCE_PRICE_REQUIRED");
  const digits = exponent(p.currency),
    scale = BigInt(10) ** BigInt(digits);
  const converted = divide(
    source * decimalUnits(p.rates[currency], 6) * scale,
    BigInt(1000000) * BigInt(10) ** BigInt(exponent(currency)),
  );
  const shipping = decimalUnits(p.shipping, digits),
    fee = decimalUnits(p.fee, digits);
  const base = converted + shipping + fee;
  const byRatio =
    p.method === "markup"
      ? divide(base * BigInt(10000 + p.profitBps), BigInt(10000))
      : divide(base * BigInt(10000), BigInt(10000 - p.profitBps));
  const minimum = base + decimalUnits(p.minimumProfit, digits);
  const step = decimalUnits(p.roundTo, digits);
  const sale =
    (((byRatio > minimum ? byRatio : minimum) + step - BigInt(1)) / step) *
    step;
  if (sale > BigInt(999999999999)) throw Error("PRICE_LIMIT");
  return {
    currency: p.currency,
    unitPrice: decimalString(sale, digits),
    converted: decimalString(converted, digits),
    shipping: p.shipping,
    fee: p.fee,
    projectedProfit: decimalString(sale - base, digits),
    method: p.method,
    profitBps: p.profitBps,
    warning:
      "اقتراح مبني على سعر مرجعي وليس تكلفة شراء مؤكدة. الشحن والرسوم لكل قطعة؛ الكوبونات والتكلفة الفعلية تراجع عند الشراء.",
  };
}
