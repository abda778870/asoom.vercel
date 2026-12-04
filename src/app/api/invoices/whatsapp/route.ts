import { NextResponse } from "next/server";
import {
  adminClient,
  authenticate,
  ApiError,
  errorResponse,
  rateLimit,
} from "@/lib/server";
import { sendWhatsAppInvoice } from "@/lib/whatsapp-invoice";
import type { Profile } from "@/lib/domain";
export const runtime = "nodejs";
export const maxDuration = 60;
function connection() {
  const token = process.env.WHATSAPP_ACCESS_TOKEN,
    phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID,
    version = process.env.WHATSAPP_GRAPH_VERSION;
  return token && phoneId && version ? { token, phoneId, version } : null;
}
function permitted(profile: Profile) {
  if (
    profile.role !== "admin" &&
    !profile.permissions.workAdmin &&
    !profile.permissions.add &&
    !profile.permissions.payment
  )
    throw new ApiError("لا توجد صلاحية لإرسال الفواتير", 403);
}
export async function GET(request: Request) {
  try {
    const { profile } = await authenticate(request);
    permitted(profile);
    return NextResponse.json(
      { configured: Boolean(connection()) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const { profile } = await authenticate(request);
    permitted(profile);
    const config = connection();
    if (!config)
      throw new ApiError(
        "الإرسال المباشر للصورة يحتاج ربط WhatsApp Business Cloud API مرة واحدة. فتح المحادثة والمشاركة اليدوية متاحان دون الربط.",
        503,
      );
    if (Number(request.headers.get("content-length") || 0) > 2300000)
      throw new ApiError("صورة الفاتورة كبيرة", 413);
    const form = await request.formData(),
      file = form.get("file"),
      orderId = String(form.get("orderId") || "");
    if (form.get("consent") !== "true")
      throw new ApiError("أكّدي موافقة العميل وفتح نافذة المحادثة قبل الإرسال");
    if (
      !(file instanceof File) ||
      file.type !== "image/png" ||
      file.size > 2097152 ||
      file.size < 8 ||
      !/^[0-9a-f-]{36}$/i.test(orderId)
    )
      throw new ApiError("ملف فاتورة أو معرّف طلب غير صالح");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (![137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n))
      throw new ApiError("صورة الفاتورة غير صالحة");
    const admin = adminClient();
    const { data: order, error } = await admin
      .from("orders")
      .select("customer_id,number")
      .eq("id", orderId)
      .maybeSingle();
    if (error || !order) throw new ApiError("تعذر العثور على الطلب");
    const { data: customer, error: customerError } = await admin
      .from("customers")
      .select("phone")
      .eq("id", order.customer_id)
      .maybeSingle();
    if (customerError || !customer?.phone)
      throw new ApiError("لا يوجد رقم عميل صالح لهذا الطلب");
    await rateLimit(request, "whatsapp-user", 15, 900, profile.id);
    await rateLimit(request, "whatsapp-order", 1, 60, orderId);
    try {
      const result = await sendWhatsAppInvoice(
        config,
        customer.phone,
        new Blob([bytes], { type: "image/png" }),
        order.number,
      );
      return NextResponse.json(result, {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      throw new ApiError(
        error instanceof Error && !/fetch|network|timeout/i.test(error.message)
          ? error.message
          : "لم يتأكد إرسال الفاتورة؛ راجعي محادثة العميل قبل إعادة المحاولة.",
        502,
      );
    }
  } catch (error) {
    return errorResponse(error);
  }
}
