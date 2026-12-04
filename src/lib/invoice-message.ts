import { BRAND_NAME } from "./brand";
export function invoiceGreeting(name: string, number: number) {
  return `مرحباً ${name.trim()} 🌷\nيسعدنا خدمتك في ${BRAND_NAME} 💜\nجهزنا لك فاتورة طلبك #AS-${number}، وسنرسل صورتها في الرسالة التالية.\nشكراً لثقتك بنا، ولأي استفسار نحن هنا لخدمتك ✨`;
}
