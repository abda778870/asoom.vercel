import { whatsappLink } from "./domain";
export function whatsappNumber(phone: string) {
  const number = new URL(whatsappLink(phone, "")).pathname.slice(1);
  if (!/^[1-9]\d{7,14}$/.test(number))
    throw new Error("رقم العميل غير صالح لواتساب؛ راجعيه في بيانات العميل.");
  return number;
}
export type WhatsAppConnection = {
  token: string;
  phoneId: string;
  version: string;
};
export async function sendWhatsAppInvoice(
  connection: WhatsAppConnection,
  phone: string,
  bytes: Blob,
  number: number,
  request: typeof fetch = fetch,
) {
  const recipient = whatsappNumber(phone);
  if (
    !/^\d+$/.test(connection.phoneId) ||
    !/^v\d+\.\d+$/.test(connection.version) ||
    !connection.token
  )
    throw new Error("ربط واتساب غير صالح");
  const root = `https://graph.facebook.com/${connection.version}/${connection.phoneId}`;
  const headers = { Authorization: `Bearer ${connection.token}` };
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", "image/png");
  form.set("file", bytes, `AS-${number}.png`);
  const upload = await request(`${root}/media`, {
    method: "POST",
    headers,
    body: form,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  const media = await upload.json().catch(() => null);
  if (!upload.ok || !media?.id || !/^\d+$/.test(media.id))
    throw new Error(
      "لم يؤكد واتساب رفع صورة الفاتورة. راجعي الربط قبل إعادة المحاولة.",
    );
  const response = await request(`${root}/messages`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: recipient,
      type: "image",
      image: { id: media.id, caption: `ASOOM WORLDS · فاتورة AS-${number}` },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.messages?.[0]?.id !== "string")
    throw new Error(
      "لم يتأكد قبول واتساب للرسالة. قد يلزم أن يراسل العميل رقم العمل لفتح نافذة 24 ساعة؛ راجعي المحادثة قبل إعادة الإرسال لتفادي التكرار.",
    );
  return { accepted: true, recipient }; // API acceptance is not proof of delivery/read.
}
