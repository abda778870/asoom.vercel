/** Use international WhatsApp digits; a bare 9-digit number is local to Yemen. */
export function intakeWhatsAppPhone(raw: string): string | null {
  const value = raw
    .trim()
    .replace(/[٠-٩۰-۹]/g, (digit) =>
      String(digit.charCodeAt(0) - (digit >= "۰" ? 0x6f0 : 0x660)),
    )
    .replace(/[\s()-]/g, "");
  if (!/^\+?[0-9]+$/.test(value)) return null;
  const explicit = value.startsWith("+") || value.startsWith("00");
  let number = value.startsWith("+")
    ? value.slice(1)
    : value.startsWith("00")
      ? value.slice(2)
      : value;
  if (!explicit && number.length === 9) number = "967" + number;
  return /^[1-9][0-9]{7,14}$/.test(number) ? number : null;
}
