import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  authenticate,
  errorResponse,
  rateLimit,
} from "@/lib/server";
import {
  createRecoveryBackup,
  sendRecoveryBackup,
} from "@/lib/recovery-server";
import {
  decryptRecoveryBundle,
  RECOVERY_LIMIT,
  recoveryHash,
  recoverySummary,
} from "@/lib/recovery-bundle";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const { profile } = await authenticate(request);
    if (profile.role !== "admin")
      throw new ApiError("النسخ والاسترجاع للأدمن فقط", 403);
    await rateLimit(request, "recovery", 6, 300);
    if (
      Number(request.headers.get("content-length") || 0) >
      RECOVERY_LIMIT + 10000
    )
      throw new ApiError("ملف الاسترجاع كبير جداً", 413);
    const form = await request.formData();
    const action = form.get("action"),
      password = String(form.get("password") || "");
    if (action === "export") {
      const { bytes } = await createRecoveryBackup(password);
      const name = `asoom-recovery-${new Date().toISOString().replace(/[:.]/g, "-")}.asoom`;
      let delivered = false;
      if (form.get("sendTelegram") === "true") {
        try {
          await sendRecoveryBackup(bytes, name);
          delivered = true;
        } catch {
          /* Still return the independent local encrypted copy, explicitly marked not delivered. */
        }
      }
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="${name}"`,
          "X-Telegram-Delivered": String(delivered),
          "Cache-Control": "no-store, private",
        },
      });
    }
    if (!["preview", "restore"].includes(String(action)))
      throw new ApiError("عملية غير صالحة");
    const file = form.get("file");
    if (!(file instanceof File) || file.size > RECOVERY_LIMIT)
      throw new ApiError("اختاري ملف الاسترجاع المشفّر حتى 3 ميجابايت");
    const bytes = Buffer.from(await file.arrayBuffer());
    let snapshot;
    try {
      snapshot = decryptRecoveryBundle(bytes, password);
    } catch (e) {
      throw new ApiError((e as Error).message);
    }
    const targetHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname;
    const hash = recoveryHash(bytes);
    if (action === "preview")
      return NextResponse.json(
        { ...recoverySummary(snapshot), fileHash: hash, targetHost },
        { headers: { "Cache-Control": "no-store" } },
      );
    if (
      form.get("fileHash") !== hash ||
      form.get("confirmation") !== targetHost
    )
      throw new ApiError(
        "عايني النسخة ثم اكتبي اسم قاعدة الوجهة كما يظهر للتأكيد.",
      );
    if (
      snapshot.orders.some(
        (order) =>
          Array.isArray(order.items) && order.items.some((item) => item?.image),
      )
    ) {
      const ready = await adminClient().rpc("item_images_ready");
      if (ready.error || ready.data !== true)
        throw new ApiError(
          "طبّقي تحديث صور المنتجات 010 في قاعدة الوجهة قبل الاسترجاع؛ لم نغيّر البيانات.",
          503,
        );
    }
    const { data, error } = await adminClient().rpc(
      "restore_business_snapshot",
      { snapshot, actor_id: profile.id },
    );
    if (error)
      throw new ApiError(
        error.code === "P0001"
          ? "رفض الاسترجاع: تأكدي أن قاعدة الوجهة فارغة وأن مراجع المرفقات والدفعات مكتملة. لم تُستبدل بيانات موجودة."
          : "تعذر الاسترجاع بسبب بيانات غير صالحة أو ترحيل ناقص. تم التراجع عن العملية كاملة.",
        409,
      );
    return NextResponse.json(
      {
        ok: true,
        result: data,
        notice:
          "أعيدت بيانات العمل. اربطي نفس بوت تليجرام لعرض المرفقات. حساب الأدمن الحالي باقٍ؛ أعيدي إنشاء حسابات الفريق يدوياً.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return errorResponse(e);
  }
}
