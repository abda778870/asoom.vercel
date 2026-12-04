import { createHmac, randomInt } from "node:crypto";
export function newEmailCode() {
  return randomInt(0, 100000000).toString().padStart(8, "0");
}
export function emailCodeDigest(
  secret: string,
  uid: string,
  challenge: string,
  email: string,
  code: string,
) {
  return createHmac("sha256", secret)
    .update(
      JSON.stringify([
        "asoom-email-onboarding-v1",
        uid,
        challenge,
        email,
        code,
      ]),
    )
    .digest("hex");
}
export function normalizeEmailCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input
    .trim()
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0));
  return /^\d{8}$/.test(code) ? code : null;
}
