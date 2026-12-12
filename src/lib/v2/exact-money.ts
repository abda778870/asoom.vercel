/** P06 independent arithmetic only. This module chooses NO business/accounting policy and writes nothing. */
export type ExactMoney = { currency: string; minor: string };
export type Rounding = "floor" | "half-up" | "half-even";
export class MoneyError extends Error {}
export function units(value: unknown): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,23})$/.test(value))
    throw new MoneyError("INVALID_UNITS");
  return BigInt(value);
}
export function currency(value: unknown): asserts value is string {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value))
    throw new MoneyError("INVALID_CURRENCY");
}
export function money(code: string, amount: bigint): ExactMoney {
  currency(code);
  const minor = amount.toString();
  units(minor);
  return { currency: code, minor };
}
export function assertMoney(value: unknown): asserts value is ExactMoney {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== "currency,minor"
  )
    throw new MoneyError("INVALID_MONEY");
  currency((value as ExactMoney).currency);
  units((value as ExactMoney).minor);
}
export function sumMoney(
  values: readonly ExactMoney[],
  code: string,
): ExactMoney {
  currency(code);
  let sum = BigInt(0);
  for (const v of values) {
    assertMoney(v);
    if (v.currency !== code) throw new MoneyError("MIXED_CURRENCIES");
    sum += units(v.minor);
  }
  return money(code, sum);
}
export function roundRatio(
  numerator: bigint,
  denominator: bigint,
  mode: Rounding,
) {
  if (
    numerator < BigInt(0) ||
    denominator <= BigInt(0) ||
    !["floor", "half-up", "half-even"].includes(mode)
  )
    throw new MoneyError("INVALID_RATIO");
  const quotient = numerator / denominator,
    remainder = numerator % denominator;
  if (mode === "floor" || remainder * BigInt(2) < denominator) return quotient;
  if (
    remainder * BigInt(2) > denominator ||
    mode === "half-up" ||
    quotient % BigInt(2) === BigInt(1)
  )
    return quotient + BigInt(1);
  return quotient;
}
export function decimalToMoney(
  raw: string,
  code: string,
  exponent: number,
): ExactMoney {
  currency(code);
  if (
    !Number.isSafeInteger(exponent) ||
    exponent < 0 ||
    exponent > 6 ||
    typeof raw !== "string" ||
    !/^\d+(?:\.\d+)?$/.test(raw) ||
    raw.length > 32
  )
    throw new MoneyError("INVALID_DECIMAL");
  const [whole, fraction = ""] = raw.split(".");
  if (fraction.length > exponent)
    throw new MoneyError("EXPLICIT_ROUNDING_REQUIRED");
  return money(
    code,
    BigInt(whole) * BigInt(10) ** BigInt(exponent) +
      BigInt((fraction + "0".repeat(exponent)).slice(0, exponent) || "0"),
  );
}
export function moneyToDecimal(value: ExactMoney, exponent: number) {
  assertMoney(value);
  if (!Number.isSafeInteger(exponent) || exponent < 0 || exponent > 6)
    throw new MoneyError("INVALID_EXPONENT");
  const scale = BigInt(10) ** BigInt(exponent),
    amount = units(value.minor);
  return exponent
    ? `${amount / scale}.${(amount % scale).toString().padStart(exponent, "0")}`
    : amount.toString();
}
export type FxSnapshot = {
  from: string;
  to: string;
  fromExponent: number;
  toExponent: number;
  numerator: string;
  denominator: string;
  rounding: Rounding;
  source: string;
  observedAt: string;
};
export function assertInstant(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new MoneyError("INVALID_INSTANT");
}
export function convertWithSnapshot(value: ExactMoney, fx: FxSnapshot) {
  assertMoney(value);
  assertInstant(fx.observedAt);
  currency(fx.from);
  currency(fx.to);
  if (
    value.currency !== fx.from ||
    fx.from === fx.to ||
    !Number.isSafeInteger(fx.fromExponent) ||
    !Number.isSafeInteger(fx.toExponent) ||
    fx.fromExponent < 0 ||
    fx.toExponent < 0 ||
    fx.fromExponent > 6 ||
    fx.toExponent > 6 ||
    typeof fx.source !== "string" ||
    !fx.source.trim() ||
    fx.source.length > 1000 ||
    typeof fx.observedAt !== "string" ||
    !Number.isFinite(Date.parse(fx.observedAt))
  )
    throw new MoneyError("INVALID_FX");
  const numerator = units(fx.numerator),
    denominator = units(fx.denominator);
  if (numerator === BigInt(0) || denominator === BigInt(0))
    throw new MoneyError("INVALID_FX");
  return {
    money: money(
      fx.to,
      roundRatio(
        units(value.minor) * numerator * BigInt(10) ** BigInt(fx.toExponent),
        denominator * BigInt(10) ** BigInt(fx.fromExponent),
        fx.rounding,
      ),
    ),
    snapshot: structuredClone(fx),
  };
}
/** Exact total allocation, deterministic tie-break by permanent key, never input position. */
export function allocateLargestRemainder(
  amount: string,
  weights: readonly { key: string; weight: string }[],
): { key: string; minor: string }[] {
  const total = units(amount);
  if (
    weights.length > 1000 ||
    new Set(weights.map((w) => w.key)).size !== weights.length ||
    weights.some(
      (w) => typeof w.key !== "string" || !w.key || w.key.length > 200,
    )
  )
    throw new MoneyError("INVALID_WEIGHTS");
  const bases = weights.map((w) => ({ ...w, n: units(w.weight) })),
    sum = bases.reduce((n, w) => n + w.n, BigInt(0));
  if (sum === BigInt(0)) {
    if (total !== BigInt(0)) throw new MoneyError("ZERO_BASIS");
    return bases.map((w) => ({ key: w.key, minor: "0" }));
  }
  const rows = bases.map((w) => ({
    key: w.key,
    minor: (total * w.n) / sum,
    remainder: (total * w.n) % sum,
  }));
  let left = total - rows.reduce((n, w) => n + w.minor, BigInt(0));
  for (const row of [...rows].sort((a, b) =>
    a.remainder === b.remainder
      ? a.key < b.key
        ? -1
        : a.key > b.key
          ? 1
          : 0
      : a.remainder > b.remainder
        ? -1
        : 1,
  )) {
    if (left === BigInt(0)) break;
    row.minor++;
    left--;
  }
  if (left !== BigInt(0)) throw new MoneyError("ALLOCATION_INVARIANT");
  return rows.map((w) => ({ key: w.key, minor: w.minor.toString() }));
}
/** Compact unit-level remainder record; no array of up to one million units. Policy must explicitly select it. */
export function partitionQuantity(amount: string, quantity: number) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000)
    throw new MoneyError("INVALID_QUANTITY");
  const n = units(amount),
    q = BigInt(quantity);
  return {
    quantity,
    baseMinor: (n / q).toString(),
    firstUnitsExtra: Number(n % q),
  };
}
export function quantityPrefix(
  partition: ReturnType<typeof partitionQuantity>,
  count: number,
) {
  if (
    !Number.isSafeInteger(partition.quantity) ||
    partition.quantity < 1 ||
    partition.quantity > 10000 ||
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > partition.quantity
  )
    throw new MoneyError("INVALID_QUANTITY");
  if (
    !Number.isSafeInteger(partition.firstUnitsExtra) ||
    partition.firstUnitsExtra < 0 ||
    partition.firstUnitsExtra >= partition.quantity
  )
    throw new MoneyError("INVALID_PARTITION");
  return (
    units(partition.baseMinor) * BigInt(count) +
    BigInt(Math.min(count, partition.firstUnitsExtra))
  ).toString();
}
