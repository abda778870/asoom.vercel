/** Formatting only: signed exact minor units, never float money or a financial policy. */
import { moneyToDecimal, money } from "../v2/exact-money";
import { currencyExponent } from "../v2/financial-policy";
export function formatExact(code: string, minor: string) {
  if (!/^-?\d{1,24}$/.test(minor)) throw Error("INVALID_AMOUNT");
  const n = BigInt(minor);
  return (
    (n < BigInt(0) ? "−" : "") +
    moneyToDecimal(
      money(code, n < BigInt(0) ? -n : n),
      currencyExponent(code),
    ) +
    " " +
    code
  );
}
