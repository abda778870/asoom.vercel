import { NextResponse } from "next/server";
import {
  adminClient,
  ApiError,
  authenticate,
  databaseError,
  errorResponse,
  readJson,
  requirePermission,
} from "@/lib/server";
import { flushGarbage } from "@/lib/archive";
import { readTelegramSettings } from "@/lib/telegram-settings";
import type { AppData } from "@/lib/domain";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const { client, profile } = await authenticate(request);
    const { action, payload = {} } = await readJson(request);
    if (action === "load") {
      const { data, error } = await client.rpc("load_app");
      if (error) throw databaseError(error.code, error.message);
      const app = data.data as AppData;
      const admin = adminClient();
      if (profile.role === "admin") {
        const { count } = await admin
          .from("media_archive")
          .select("*", { count: "exact", head: true })
          .eq("status", "pending");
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
      const paths = [
        ...app.orders.map((o) => o.image),
        ...app.payments.map((p) => p.receipt),
      ].filter((p): p is string => Boolean(p));
      if (paths.length) {
        const { data: urls, error: signError } = await admin.storage
          .from("sales-media")
          .createSignedUrls(paths, 3600);
        if (signError) throw new ApiError("تعذر تحميل روابط الصور الآمنة");
        const map = new Map(urls?.map((x) => [x.path, x.signedUrl]));
        app.orders = app.orders.map((o) => ({
          ...o,
          image: o.image ? map.get(o.image) || undefined : undefined,
        }));
        app.payments = app.payments.map((p) => ({
          ...p,
          receipt: p.receipt ? map.get(p.receipt) || undefined : undefined,
        }));
      }
      return NextResponse.json(
        { data: app, profile: data.profile },
        { headers: { "Cache-Control": "no-store" } },
      );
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
      "department",
      "deleteDepartment",
      "staff",
      "deleteImage",
    ];
    if (
      !allowed.includes(action) ||
      !payload ||
      typeof payload !== "object" ||
      Array.isArray(payload)
    )
      throw new ApiError("عملية غير صالحة");
    if (action === "staff" && !payload.id) {
      if (profile.role !== "admin")
        throw new ApiError("هذه العملية للأدمن فقط", 403);
      const { name, username, password, permissions } = payload;
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 100 ||
        typeof username !== "string" ||
        !/^[a-zA-Z0-9_]{3,32}$/.test(username) ||
        typeof password !== "string" ||
        password.length < 10 ||
        password.length > 128
      )
        throw new ApiError(
          "راجعي الاسم واسم المستخدم وكلمة المرور (10 أحرف على الأقل)",
        );
      if (
        !permissions ||
        ["add", "payment", "delete", "profit"].some(
          (k) => typeof permissions[k] !== "boolean",
        )
      )
        throw new ApiError("حددي صلاحيات الموظفة");
      const admin = adminClient();
      const normalized = username.toLowerCase();
      const { data: created, error: createError } =
        await admin.auth.admin.createUser({
          email: `${normalized}@staff.asoom.internal`,
          password,
          email_confirm: true,
        });
      if (createError)
        throw new ApiError(
          "تعذر إنشاء الحساب. قد يكون اسم المستخدم مستخدماً بالفعل.",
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
        },
        active: true,
      });
      if (insertError) {
        await admin.auth.admin.deleteUser(userId);
        throw databaseError(insertError.code, insertError.message);
      }
      const { error: logError } = await admin.from("activities").insert({
        actor: profile.id,
        text: `أنشأت حساب الموظفة ${name.trim()}`,
        kind: "system",
      });
      if (logError) {
        await admin.auth.admin.deleteUser(userId);
        throw new ApiError("تعذر توثيق إنشاء الحساب؛ تم التراجع عن العملية");
      }
      return NextResponse.json({ ok: true });
    }
    if (action === "deleteImage" || action === "deleteOrder")
      requirePermission(profile, "delete");
    const { data, error } = await client.rpc("app_command", {
      action,
      payload,
    });
    if (error) throw databaseError(error.code, error.message);
    if (action === "deleteImage" || action === "deleteOrder")
      await flushGarbage();
    return NextResponse.json(data);
  } catch (error) {
    return errorResponse(error);
  }
}
