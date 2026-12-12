import { createHmac, timingSafeEqual } from "node:crypto";
export function signMediaTicket(
  path: string,
  userId: string,
  secret: string,
  now = Date.now(),
) {
  if (secret.length < 32) throw new Error("Media signing is not configured");
  const payload = Buffer.from(
    JSON.stringify({ path, userId, expires: now + 300000 }),
  ).toString("base64url");
  return `${payload}.${createHmac("sha256", secret).update(`asoom-media-v1:${payload}`).digest("base64url")}`;
}
export function verifyMediaTicket(
  ticket: string,
  secret: string,
  now = Date.now(),
): { path: string; userId: string } {
  try {
    if (secret.length < 32 || ticket.length > 1500) throw new Error();
    const [payload, signature, ...extra] = ticket.split(".");
    const expected = createHmac("sha256", secret)
      .update(`asoom-media-v1:${payload}`)
      .digest();
    const actual = Buffer.from(signature || "", "base64url");
    if (
      extra.length ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new Error();
    const value = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (
      typeof value.path !== "string" ||
      !/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png)$/.test(value.path) ||
      typeof value.userId !== "string" ||
      !Number.isFinite(value.expires) ||
      value.expires <= now ||
      value.expires > now + 300000
    )
      throw new Error();
    return { path: value.path, userId: value.userId };
  } catch {
    throw new Error("انتهت صلاحية رابط المرفق أو أنه غير صالح؛ حدّثي الصفحة.");
  }
}
