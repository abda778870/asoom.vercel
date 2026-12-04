import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import {
  adminClient,
  ApiError,
  authenticate,
  databaseError,
  errorResponse,
  rateLimit,
  readJson,
} from "@/lib/server";
import { realEmail } from "@/lib/auth-feedback";
import {
  emailCodeDigest,
  newEmailCode,
  normalizeEmailCode,
} from "@/lib/email-onboarding";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  try {
    const { user } = await authenticate(request);
    if (!user.email?.endsWith("@staff.asoom.internal"))
      throw new ApiError(
        "إضافة البريد الأول متاحة لحساب اسم المستخدم فقط. استخدمي تغيير البريد مع التأكيد للحسابات الأخرى.",
        403,
      );
    const body = await readJson(request, 2048);
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new ApiError("بيانات الطلب غير صالحة");
    const admin = adminClient();
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    if (body.action === "send") {
      const email =
        typeof body.email === "string" ? realEmail(body.email) : null;
      if (!email) throw new ApiError("أدخلي بريداً حقيقياً تملكين الوصول إليه");
      const host = process.env.SMTP_HOST,
        port = Number(process.env.SMTP_PORT || 465),
        username = process.env.SMTP_USER,
        password = process.env.SMTP_PASSWORD,
        from = process.env.SMTP_FROM;
      if (
        !host ||
        !username ||
        !password ||
        !from ||
        ![465, 587].includes(port)
      )
        throw new ApiError(
          "إرسال رمز تأكيد البريد غير مُعدّ على الخادم. على مسؤول النظام إعداد SMTP أولاً؛ لم يتم تفعيل البريد.",
          503,
        );
      await rateLimit(request, `email-send-minute:${user.id}`, 1, 60);
      await rateLimit(request, `email-send-hour:${user.id}`, 5, 3600);
      const challenge = randomUUID(),
        code = newEmailCode();
      const { error } = await admin.rpc("start_email_onboarding", {
        uid: user.id,
        challenge,
        address: email,
        digest: emailCodeDigest(secret, user.id, challenge, email, code),
      });
      if (error) throw databaseError(error.code, error.message);
      const transport = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        requireTLS: true,
        auth: { user: username, pass: password },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });
      try {
        const result = await transport.sendMail({
          from,
          to: { address: email, name: "" },
          subject: "ASOOM WORLDS — تأكيد بريد الاسترداد",
          text: `رمز تأكيد بريد حسابك في ASOOM WORLDS: ${code}\nصالح لعشر دقائق ولمرة واحدة. لا تشاركيه مع أحد. إذا لم تطلبي التأكيد فتجاهلي الرسالة.`,
        });
        if (!result.accepted?.length)
          throw new Error("SMTP did not accept recipient");
      } catch {
        await admin
          .from("email_onboarding_challenges")
          .delete()
          .eq("user_id", user.id)
          .eq("challenge_id", challenge)
          .eq("consumed", false);
        throw new ApiError(
          "تعذر تسليم طلب الإرسال لخدمة البريد. لم يُفعَّل البريد؛ تحققي من إعدادات SMTP ثم أعيدي المحاولة لاحقاً.",
          503,
        );
      } finally {
        transport.close();
      }
      return NextResponse.json(
        {
          challenge,
          message:
            "قبلت خدمة البريد رسالة التأكيد. أدخلي الرمز الذي يصلك؛ البريد لم يُفعَّل بعد.",
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (body.action !== "verify") throw new ApiError("عملية غير صالحة");
    await rateLimit(request, `email-verify:${user.id}`, 10, 600);
    const code = normalizeEmailCode(body.code);
    if (
      !code ||
      typeof body.challenge !== "string" ||
      !/^[0-9a-f-]{36}$/.test(body.challenge)
    )
      throw new ApiError("أدخلي رمز التأكيد المكوّن من ثمانية أرقام");
    const { data: item, error: lookupError } = await admin
      .from("email_onboarding_challenges")
      .select("email")
      .eq("user_id", user.id)
      .eq("challenge_id", body.challenge)
      .maybeSingle();
    if (lookupError) throw databaseError(lookupError.code, lookupError.message);
    if (!item) throw new ApiError("طلب التأكيد غير صالح؛ اطلبي رمزاً جديداً");
    const { data: email, error } = await admin.rpc("consume_email_onboarding", {
      uid: user.id,
      challenge: body.challenge,
      digest: emailCodeDigest(
        secret,
        user.id,
        body.challenge,
        item.email,
        code,
      ),
    });
    if (error) throw databaseError(error.code, error.message);
    if (!email)
      throw new ApiError(
        "الرمز غير صحيح أو منتهي أو استُخدم. بعد خمس محاولات اطلبي رمزاً جديداً.",
      );
    // Only the single-use, server-stored verified destination is confirmed. Never the request body.
    const { data: updated, error: updateError } =
      await admin.auth.admin.updateUserById(user.id, {
        email,
        email_confirm: true,
      });
    if (
      updateError ||
      updated.user?.id !== user.id ||
      updated.user.email?.toLowerCase() !== email ||
      !updated.user.email_confirmed_at
    ) {
      // Network/5xx failures may have committed: keep those proofs consumed (fail closed).
      if (
        updateError?.status &&
        updateError.status >= 400 &&
        updateError.status < 500 &&
        ![408, 429].includes(updateError.status)
      )
        await admin
          .from("email_onboarding_challenges")
          .delete()
          .eq("user_id", user.id)
          .eq("challenge_id", body.challenge);
      throw new ApiError(
        "تعذر تأكيد حفظ البريد. قد يكون مستخدماً لحساب آخر؛ أعيدي تحميل بيانات الحساب قبل طلب رمز جديد.",
        409,
      );
    }
    return NextResponse.json(
      {
        email,
        message:
          "تم إثبات ملكية البريد وتفعيله للاسترداد. يبقى اسم المستخدم وسجلاتك كما هي.",
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
