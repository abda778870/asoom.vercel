import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  ApiError,
  authenticate,
  databaseError,
  errorResponse,
  readJson,
  requirePermission,
} from "@/lib/server";
import { realEmail } from "@/lib/auth-feedback";
import { flushGarbage } from "@/lib/archive";
import { readTelegramSettings } from "@/lib/telegram-settings";
import { signMediaTicket } from "@/lib/media-tickets";
import { validAmount, type AppData } from "@/lib/domain";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const { client, profile } = await authenticate(request, true);
    const { action, payload = {} } = await readJson(request, 200000);
    if (action === "desk") {
      if (!profile.taskOnly && profile.role !== "admin")
        throw new ApiError("لا توجد صلاحية للمهام", 403);
      const op = payload?.op;
      if (
        typeof op !== "string" ||
        ![
          "configure",
          "settings",
          "list",
          "advance",
          "add",
          "edit",
          "delete",
          "message",
          "print",
          "export",
          "returns",
        ].includes(op)
      )
        throw new ApiError("عملية غير صالحة");
      if (profile.taskOnly && ["settings", "configure"].includes(op))
        throw new ApiError("للإدارة فقط", 403);
      const { data, error } = await client.rpc("desk_command", {
        op,
        input: payload,
      });
      if (error) {
        const messages: Record<string, string> = {
          FORBIDDEN: "لا تملكين صلاحية هذه المهمة",
          STALE_TASK: "انتقلت المهمة. حدّثي القائمة",
          STALE_ROLE: "تغيّرت الصلاحيات. حدّثي الصفحة",
          RECONCILE_FIRST: "راجعي التحصيل والفروقات المالية قبل المتابعة",
          DELIVERY_REQUIRED: "أكملي تسجيل التسليم أولًا",
        };
        if (messages[error.message])
          throw new ApiError(
            messages[error.message],
            error.message === "FORBIDDEN" ? 403 : 409,
          );
        throw databaseError(error.code, error.message);
      }
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (profile.taskOnly) {
      if (action !== "load")
        throw new ApiError("هذه العملية خارج مساحة المهام", 403);
      return NextResponse.json(
        {
          profile,
          data: {
            orders: [],
            payments: [],
            customers: [],
            departments: [],
            profiles: [],
            expenses: [],
            activities: [],
          },
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (action === "load") {
      const { data, error } = await client.rpc("load_app");
      if (error) throw databaseError(error.code, error.message);
      const app = data.data as AppData;
      const admin = adminClient();
      if (profile.role === "admin") {
        const { count } = await admin
          .from("media_archive")
          .select("*", { count: "exact", head: true })
          .or("file_id.is.null,storage_purged.eq.false");
        let telegramConfigured = false;
        try {
          telegramConfigured = Boolean(
            (await readTelegramSettings()).connection,
          );
        } catch {
          /* Settings screen exposes actionable integration errors without blocking sales. */
        }
        app.integration = {
          telegramConfigured,
          pendingImages: count || 0,
        };
      }
      const mediaUrl = (path: string | undefined) =>
        path
          ? `/api/media?ticket=${encodeURIComponent(signMediaTicket(path, profile.id, process.env.SUPABASE_SERVICE_ROLE_KEY || ""))}`
          : undefined;
      app.orders = app.orders.map((order) => ({
        ...order,
        image: mediaUrl(order.image),
        items:
          order.items?.map((item) => ({
            ...item,
            imageUrl: mediaUrl(item.image),
          })) ?? order.items,
      }));
      for (const invoice of Object.values(app.invoices || {})) {
        invoice.order.image = mediaUrl(invoice.order.image);
        invoice.order.items = invoice.order.items?.map((item) => ({
          ...item,
          imageUrl: mediaUrl(item.image),
        }));
      }
      app.payments = app.payments.map((payment) => ({
        ...payment,
        receipt: mediaUrl(payment.receipt),
      }));
      return NextResponse.json(
        { data: app, profile: data.profile },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (action === "roles") {
      if (profile.role !== "admin")
        throw new ApiError("إدارة القوالب للأدمن فقط", 403);
      if (!["list", "save", "apply"].includes(payload?.operation))
        throw new ApiError("عملية غير صالحة");
      const { data, error } = await client.rpc("staff_roles", {
        action: payload.operation,
        payload,
      });
      if (error?.code === "23505")
        throw new ApiError("اسم القالب مستخدم. اختاري اسمًا آخر", 409);
      if (error) throw databaseError(error.code, error.message);
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    const financial = action === "payment" || action === "expense";
    if (financial) {
      if (action === "expense") requirePermission(profile, "workAdmin");
      if (
        typeof payload?.requestId !== "string" ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(
          payload.requestId,
        )
      )
        throw new ApiError("حدّثي الصفحة للحصول على معرف عملية صالح");
      if (action === "payment") requirePermission(profile, "payment");
      if (!validAmount(payload?.amount))
        throw new ApiError("أدخلي مبلغاً موجباً بمنزلتين عشريتين كحد أقصى");
    }
    const allowed = [
      "order",
      "editOrder",
      "customer",
      "payment",
      "expense",
      "status",
      "batch",
      "deleteOrder",
      "trash",
      "restore",
      "purge",
      "department",
      "deleteDepartment",
      "deleteStaff",
      "staff",
      "teamRole",
      "deleteImage",
    ];
    if (
      !allowed.includes(action) ||
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    )
      throw new ApiError("عملية غير صالحة");
    if (
      ["order", "editOrder"].includes(action) &&
      payload.itemImagesVersion === 1
    ) {
      const ready = await client.rpc("item_images_ready");
      if (ready.error || ready.data !== true)
        throw new ApiError(
          "يلزم تطبيق تحديث صور المنتجات 010 قبل الحفظ. لم نغيّر الطلب.",
          503,
        );
    }
    if (["trash", "restore", "purge", "deleteOrder"].includes(action)) {
      requirePermission(profile, "delete");
      if (
        action !== "deleteOrder" &&
        (!["order", "customer", "payment", "expense", "activity"].includes(
          payload.kind,
        ) ||
          typeof payload.id !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            payload.id,
          ))
      )
        throw new ApiError("سجل غير صالح");
      if (payload.kind === "payment") requirePermission(profile, "payment");
      if (
        (payload.kind === "activity" || action === "purge") &&
        profile.role !== "admin"
      )
        throw new ApiError("هذه العملية لإدارة النظام فقط", 403);
      if (
        payload.kind === "expense" &&
        profile.role !== "admin" &&
        !profile.permissions.workAdmin
      )
        throw new ApiError("حذف المصروفات لإدارة العمل فقط", 403);
      if (action === "purge" && payload.confirmation !== "حذف نهائي")
        throw new ApiError("اكتبي حذف نهائي لتأكيد العملية");
      const ready = await client.rpc("recycle_bin_ready");
      if (ready.error || ready.data !== true)
        throw new ApiError(
          "يلزم تطبيق تحديث سلة المحذوفات 009 قبل حذف أو استرجاع السجلات. لم نحذف شيئاً.",
          503,
        );
    }
    if (action === "deleteStaff") {
      if (profile.role !== "admin")
        throw new ApiError("حذف الموظفين لإدارة النظام فقط", 403);
      if (
        typeof payload.id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          payload.id,
        )
      )
        throw new ApiError("معرّف الموظف غير صالح");
      if (payload.id.toLowerCase() === profile.id.toLowerCase())
        throw new ApiError("لا يمكنك حذف حسابك الحالي", 403);
      const { data, error } = await client.rpc("delete_staff", {
        target_id: payload.id,
      });
      if (error) throw databaseError(error.code, error.message);
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (action === "teamRole") {
      if (profile.role !== "admin")
        throw new ApiError("هذه العملية للأدمن فقط", 403);
      if (
        typeof payload.id !== "string" ||
        !["admin", "staff"].includes(payload.role)
      )
        throw new ApiError("دور غير صالح");
      const { data, error } = await client.rpc("set_team_role", {
        target_id: payload.id,
        new_role: payload.role,
      });
      if (error) throw databaseError(error.code, error.message);
      return NextResponse.json(data, {
        headers: { "Cache-Control": "no-store" },
      });
    }
    if (action === "staff" && !payload.id) {
      if (profile.role !== "admin")
        throw new ApiError("هذه العملية للأدمن فقط", 403);
      const { name, username, password, permissions } = payload;
      const email =
        typeof payload.email === "string" ? realEmail(payload.email) : null;
      const invited = Boolean(payload.email);
      if (invited && !email)
        throw new ApiError("أدخلي بريداً حقيقياً صالحاً للدعوة والاسترداد");
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 100 ||
        typeof username !== "string" ||
        !/^[a-zA-Z0-9_]{3,32}$/.test(username) ||
        (!invited &&
          (typeof password !== "string" ||
            password.length < 10 ||
            password.length > 128))
      )
        throw new ApiError(
          "راجعي الاسم واسم المستخدم وكلمة المرور (10 أحرف على الأقل)",
        );
      if (
        permissions?.workAdmin !== undefined &&
        typeof permissions.workAdmin !== "boolean"
      )
        throw new ApiError("صلاحيات عمل غير صالحة");
      if (
        !permissions ||
        ["add", "payment", "delete", "profit"].some(
          (k) => typeof permissions[k] !== "boolean",
        )
      )
        throw new ApiError("حددي صلاحيات الموظفة");
      // An old schema reserves archived names globally. Fail before provisioning an Auth identity.
      const ready = await client.rpc("staff_usernames_ready");
      if (ready.error || ready.data !== true)
        throw new ApiError(
          "يلزم تطبيق تحديث حسابات الموظفين 011 قبل الإنشاء؛ لم ننشئ أي حساب.",
          503,
        );
      const admin = adminClient();
      const normalized = username.toLowerCase();
      const existingName = await admin
        .from("profiles")
        .select("id")
        .eq("username", normalized)
        .is("deleted_at", null)
        .maybeSingle();
      if (existingName.error)
        throw databaseError(
          existingName.error.code,
          existingName.error.message,
        );
      if (existingName.data)
        throw new ApiError("اسم المستخدم موجود بالفعل؛ لم نرسل دعوة جديدة");
      const { data: created, error: createError } = invited
        ? await admin.auth.admin.inviteUserByEmail(email!, {
            redirectTo: `${new URL(request.url).origin}/reset-password`,
          })
        : await admin.auth.admin.createUser({
            // Never reuse a removed employee's Auth identity or technical email.
            // Username login resolves the current profile's Auth email server-side.
            email: `staff-${randomUUID()}@staff.asoom.internal`,
            password,
            email_confirm: true,
          });
      if (createError)
        throw new ApiError(
          invited
            ? "لم تتأكد دعوة الحساب. قد يكون البريد مستخدماً أو إرسال الدعوات غير مُعدّ (SMTP/حدود الإرسال). لا تعيدي الإرسال بسرعة."
            : "تعذر إنشاء الحساب. قد يكون اسم المستخدم مستخدماً بالفعل.",
        );
      const userId = created.user.id;
      const { error: insertError } = await admin.from("profiles").insert({
        id: userId,
        name: name.trim(),
        username: normalized,
        role: "staff",
        permissions: {
          add: permissions.add,
          payment: permissions.payment,
          delete: permissions.delete,
          profit: permissions.profit,
          workAdmin: permissions.workAdmin === true,
        },
        active: true,
      });
      if (insertError) {
        // Invitations can refer to a previously invited identity: never delete it on failure.
        if (invited)
          throw new ApiError(
            "قُبل طلب الدعوة لكن تعذر تسجيل ملف الصلاحيات. لم نحذف الحساب أو نستبدل ملفاً موجوداً؛ راجعي مسؤول المشروع قبل إعادة الدعوة.",
            503,
          );
        const cleanup = await admin.auth.admin.deleteUser(userId);
        if (cleanup.error)
          throw new ApiError(
            "تعذر إكمال الحساب أو تأكيد التراجع عنه. راجعي مسؤول المشروع قبل إعادة المحاولة.",
            503,
          );
        throw databaseError(insertError.code, insertError.message);
      }
      const { error: logError } = await admin.from("activities").insert({
        actor: profile.id,
        text: `أنشأت حساب الموظفة ${name.trim()}`,
        kind: "system",
      });
      if (logError) {
        // Do not delete a provisioned account that might already own business records.
        throw new ApiError(
          "أُنشئ ملف الحساب لكن تعذر توثيق العملية في النشاط. أبقينا الحساب وبياناته؛ راجعي الفريق قبل إعادة الإنشاء.",
          503,
        );
      }
      return NextResponse.json({ ok: true });
    }
    if (action === "deleteImage" || action === "deleteOrder")
      requirePermission(profile, "delete");
    const { data, error } = await client.rpc(
      financial ? "financial_command" : "business_command",
      {
        action,
        payload,
      },
    );
    if (error) throw databaseError(error.code, error.message);
    if (action === "deleteImage" || action === "purge")
      await flushGarbage().catch(() => {
        /* The committed deletion is not retried: cleanup is durable and scheduled. */
      });
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
