import { readBoundedResponse } from "../server/bounded-response";
import {
  productionOperationsEnabled,
  operationsContext,
  withProductionOperations,
  withOperationsActor,
} from "./production-context";
import { authenticateOriginalOperations } from "./production-auth";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import {
  isolatedOperationsEnabled,
  operationsDb,
  hash,
  readState,
  transact,
} from "./store";
import {
  executeEngine,
  panelFor,
  legacyCommand,
  text,
  integer,
  addAssistantItem,
  getOrder,
} from "./service";
import {
  assertGrantValid,
  validateExtensionPayload,
} from "../v2/extension-contract";
import type { EngineSection } from "../operations-ui";

const COOKIE = "asoom_local_operations";
export function cookieAttributes(request: Request) {
  return (request.headers.get("origin") || request.url).startsWith("https:")
    ? "; Secure; SameSite=None; Partitioned"
    : "; SameSite=Strict";
}

const sections = new Set([
  "pricing",
  "invoices",
  "transfers",
  "purchase",
  "shipping",
  "returns",
  "advisor",
]);
export function reply(
  body: unknown,
  status = 200,
  extra: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store, private",
      Pragma: "no-cache",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
  });
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) throw new Error("ORIGIN_REQUIRED");
  const url = new URL(origin);
  if (
    url.host !== request.headers.get("host") &&
    origin !== new URL(request.url).origin
  )
    throw new Error("ORIGIN_DENIED");
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("ORIGIN_DENIED");
}
export async function body(request: Request): Promise<Record<string, unknown>> {
  if (!request.body) throw new Error("INVALID_BODY");
  let bytes: Buffer;
  try {
    bytes = await readBoundedResponse(
      new Response(request.body, { headers: request.headers }),
      65536,
      10000,
    );
  } catch (error) {
    throw Error(
      (error as Error).message === "RESPONSE_BODY_LIMIT"
        ? "BODY_LIMIT"
        : "INVALID_BODY",
    );
  }
  const value = JSON.parse(bytes.toString("utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("INVALID_BODY");
  return value;
}
async function session(request: Request) {
  const token = (request.headers.get("cookie") || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(COOKIE + "="))
    ?.slice(COOKIE.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new Error("UNAUTHORIZED");
  const db = await operationsDb();
  const result = await db.query<{ csrf: string; profile_id: string }>(
    "select csrf,profile_id from sessions where token_hash=$1 and expires_at>$2",
    [hash(token), Date.now()],
  );
  const s = result.rows[0];
  if (!s) throw new Error("UNAUTHORIZED");
  const state = await readState();
  const profile = state.data.profiles.find(
    (p) => p.id === s.profile_id && p.active,
  );
  if (!profile) throw new Error("UNAUTHORIZED");
  return { profile, csrf: s.csrf, token };
}
export async function operationsHttp(
  request: Request,
  segments: string[],
): Promise<Response> {
  if (productionOperationsEnabled() && !operationsContext()) {
    try {
      const path = segments.join("/");
      // Staff preview login, workspace snapshots, local media and recovery endpoints never exist in production.
      if (
        ["login", "logout", "workspace", "command", "media"].includes(path) ||
        path.startsWith("media/") ||
        path.startsWith("recovery/")
      )
        return reply({ error: "NOT_FOUND" }, 404);
      const delegated =
        path.startsWith("customer/") ||
        path.startsWith("intake/customer/") ||
        path === "extension/import";
      if (
        !delegated &&
        !/^Bearer \S+$/.test(request.headers.get("authorization") || "")
      )
        return reply({ error: "UNAUTHORIZED" }, 401);
      const actor = delegated
        ? undefined
        : await authenticateOriginalOperations(request);
      return await withProductionOperations(actor, async () => {
        const response = await operationsHttp(request, segments);
        // The outbox is independent of the financial commit; background send never changes the result.
        if (
          response.ok &&
          request.method === "POST" &&
          [
            "engine",
            "execute",
            "advanced",
            "command",
            "customer",
            "intake",
          ].includes(segments[0])
        ) {
          try {
            await (
              await import("./smart-notifications")
            ).collectNotifications();
            const { after } = await import("next/server");
            after(async () => {
              try {
                await withProductionOperations(actor, () =>
                  import("./smart-notifications").then((m) =>
                    m.tickNotifications(),
                  ),
                );
              } catch {
                /* Authorized cron/tick retains recovery. */
              }
            });
          } catch {
            /* Never roll back an already committed financial action. */
          }
        }
        return response;
      });
    } catch (error) {
      if (
        (error as { status?: number }).status === 401 ||
        (error as Error).message === "UNAUTHORIZED"
      )
        return reply({ error: "UNAUTHORIZED" }, 401);
      return reply(
        { error: "تعذر التحقق من الجلسة أو الاتصال بقاعدة البيانات الأصلية." },
        503,
      );
    }
  }
  if (!isolatedOperationsEnabled() && !operationsContext())
    return reply({ error: "NOT_FOUND" }, 404);
  try {
    const path = segments.join("/");
    if (path.startsWith("intake/customer/"))
      return await (
        await import("./intake")
      ).intakeCustomer(request, segments.slice(2));
    if (path.startsWith("customer/"))
      return await (
        await import("./customer-http")
      ).customerHttp(request, segments.slice(1));
    if (path === "extension/import") return await extensionImport(request);
    if (request.method !== "GET") sameOrigin(request);
    if (path === "login" && request.method === "POST") {
      const input = await body(request);
      const username = typeof input.username === "string" ? input.username : "";
      const password = typeof input.password === "string" ? input.password : "";
      const key = ["preview", "viewer"].includes(username)
        ? username
        : "unknown";
      const db = await operationsDb();
      const attempts = await db.query<{ attempts: number; reset_at: number }>(
        "insert into login_attempts(key,attempts,reset_at) values($1,1,$2) on conflict(key) do update set attempts=case when login_attempts.reset_at<$3 then 1 else login_attempts.attempts+1 end, reset_at=case when login_attempts.reset_at<$3 then $2 else login_attempts.reset_at end returning attempts,reset_at",
        [key, Date.now() + 600000, Date.now()],
      );
      if (attempts.rows[0].attempts > 20) throw new Error("RATE_LIMITED");
      const expected =
        process.env.ASOOM_PREVIEW_PASSWORD || "asoom-preview-2026";
      if (
        !["preview", "viewer"].includes(username) ||
        !timingSafeEqual(
          Buffer.from(hash(password)),
          Buffer.from(hash(expected)),
        )
      )
        throw new Error("UNAUTHORIZED");
      const state = await readState();
      const profile = state.data.profiles.find((p) => p.username === username)!;
      const token = randomBytes(32).toString("hex"),
        csrf = randomBytes(32).toString("hex");
      await db.query(
        "insert into sessions(token_hash,csrf,profile_id,expires_at) values($1,$2,$3,$4)",
        [hash(token), csrf, profile.id, Date.now() + 28800000],
      );
      const secure = cookieAttributes(request);
      return reply({ csrf }, 200, {
        "Set-Cookie": `${COOKIE}=${token}; HttpOnly; Path=/; Max-Age=28800${secure}`,
      });
    }
    const originalActor = operationsContext()?.actor;
    const s = originalActor
      ? { profile: originalActor, csrf: "", token: "" }
      : await session(request);
    if (
      !originalActor &&
      request.method !== "GET" &&
      request.headers.get("x-asoom-csrf") !== s.csrf
    )
      throw new Error("CSRF_DENIED");
    if (path.startsWith("notifications/"))
      return await (
        await import("./smart-notifications")
      ).notificationsHttp(request, segments.slice(1).join("/"), s.profile);
    if (path === "shein-connect" && request.method === "GET") {
      const { sheinConnectPlan } = await import("./shein-connect");
      return reply(sheinConnectPlan(await readState(), s.profile));
    }
    if (path === "purchase-basket")
      return await (
        await import("./purchase-journey")
      ).basketHttp(request, s.profile);
    if (path === "purchase-journey")
      return await (
        await import("./purchase-journey")
      ).journeyHttp(request, s.profile);
    if (path.startsWith("intelligence/"))
      return await (
        await import("./product-intelligence")
      ).intelligenceHttp(request, segments.slice(1), s.profile);
    if (path === "schedules" || path.startsWith("schedules/"))
      return await (
        await import("./scheduler")
      ).schedulerHttp(request, segments.slice(1), s.profile);
    if (path.startsWith("intake/admin/"))
      return await (
        await import("./intake")
      ).intakeAdmin(request, segments.slice(2), s.profile);
    if (
      segments[0] === "proof-media" &&
      segments.length === 3 &&
      request.method === "GET"
    ) {
      if (s.profile.role !== "admin" && !s.profile.permissions.payment)
        throw Error("FORBIDDEN");
      return (await import("./proof-media")).proofImageResponse(
        await readState(),
        segments[1],
        segments[2],
      );
    }
    if (path === "media" && request.method === "POST") {
      if (!(
        s.profile.role === "admin" ||
        s.profile.permissions.add ||
        s.profile.permissions.payment
      ))
        throw new Error("FORBIDDEN");
      const form = await request.formData();
      const file = form.get("file");
      if (
        !(file instanceof File) ||
        file.size > 5 * 1024 * 1024 ||
        file.size < 4
      )
        throw new Error("INVALID_MEDIA");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255)
        throw new Error("JPEG_ONLY");
      const path = s.profile.id + "/" + randomUUID() + ".jpg";
      await (
        await operationsDb()
      ).query("insert into private_media(path,actor,bytes) values($1,$2,$3)", [
        path,
        s.profile.id,
        bytes,
      ]);
      return reply({ confirmed: true, path });
    }
    if (path.startsWith("media/") && request.method === "GET") {
      const pathKey = path.slice(6);
      const state = await readState();
      const rows = await (
        await operationsDb()
      ).query<{ actor: string; bytes: Uint8Array }>(
        "select actor,bytes from private_media where path=$1",
        [pathKey],
      );
      const media = rows.rows[0];
      const attached =
        state.data.orders.some((o) =>
          o.items?.some((i) => i.image === pathKey),
        ) || state.data.payments.some((p) => p.receipt === pathKey);
      if (!media || (!attached && media.actor !== s.profile.id))
        throw new Error("FORBIDDEN");
      return new Response(Buffer.from(media.bytes), {
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "no-store, private",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (path === "logout" && request.method === "POST") {
      await (
        await operationsDb()
      ).query("delete from sessions where token_hash=$1", [hash(s.token)]);
      return reply({ ok: true }, 200, {
        "Set-Cookie": `${COOKIE}=; HttpOnly; Path=/; Max-Age=0${cookieAttributes(request)}`,
      });
    }
    if (path === "workspace" && request.method === "GET") {
      const state = await readState();
      const data = structuredClone(state.data);
      data.itemImagesReady = true;
      for (const order of data.orders)
        for (const item of order.items || [])
          if (item.image) item.imageUrl = "/api/operations/media/" + item.image;
      for (const payment of data.payments)
        if (payment.receipt)
          payment.receipt = "/api/operations/media/" + payment.receipt;
      if (!s.profile.permissions.profit && s.profile.role !== "admin") {
        data.orders.forEach((o) => (o.cost = null));
        data.expenses = [];
        data.profiles = [s.profile];
      }
      const documents = Object.fromEntries(
        Object.entries(state.flows)
          .filter(([, flow]) => flow.approved && flow.document)
          .map(([id, flow]) => {
            const document = structuredClone(flow.document!);
            if (!s.profile.permissions.profit && s.profile.role !== "admin")
              document.order.cost = null;
            for (const item of document.order.items || [])
              if (item.image)
                item.imageUrl = "/api/operations/media/" + item.image;
            return [
              id,
              { ...document, price: flow.price, approvedAt: flow.approvedAt },
            ];
          }),
      );
      return reply({ data, profile: s.profile, csrf: s.csrf, documents });
    }
    if (path === "command" && request.method === "POST") {
      const input = await body(request);
      const action = text(input.action, 40);
      const p = input.payload;
      if (!p || typeof p !== "object" || Array.isArray(p))
        throw new Error("INVALID_BODY");
      if (action === "payment" && (p as Record<string, unknown>).receipt) {
        const receipt = text((p as Record<string, unknown>).receipt, 150);
        const found = await (
          await operationsDb()
        ).query("select 1 from private_media where path=$1 and actor=$2", [
          receipt,
          s.profile.id,
        ]);
        if (!found.rows.length) throw new Error("INVALID_MEDIA_REFERENCE");
      }
      const result = await transact(
        s.profile,
        text(input.operationId, 100),
        input,
        action,
        String((p as Record<string, unknown>).id || "workspace"),
        (state) =>
          legacyCommand(state, s.profile, action, p as Record<string, unknown>),
      );
      return reply(result);
    }
    if (path === "recovery/download" && request.method === "GET") {
      if (s.profile.role !== "admin") throw new Error("FORBIDDEN");
      const { createReadStream } = await import("node:fs");
      const { stat } = await import("node:fs/promises");
      const { resolve } = await import("node:path");
      const filename = "ASOOM-FINAL-VERIFICATION-001-restore.zip";
      const file = resolve("recovery/final-verification-001", filename);
      let size: number;
      try {
        size = (await stat(file)).size;
      } catch {
        return reply({ error: "RESTORE_ARCHIVE_NOT_READY" }, 503);
      }
      return new Response(
        Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
        {
          headers: {
            "Content-Type": "application/zip",
            "Content-Length": String(size),
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Cache-Control": "no-store, private",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
    if (path === "recovery/export" && request.method === "POST")
      return reply(
        await (await import("./recovery")).exportWorkspace(s.profile),
      );
    if (path === "advanced/share" && request.method === "POST") {
      const input = await body(request);
      return reply(
        (await import("./advanced")).campaignShare(
          await readState(),
          s.profile,
          text(input.orderId),
          text(input.campaignId),
        ),
      );
    }
    if (path === "supplier-batch" && request.method === "GET")
      return reply(
        (await import("./supplier-batch")).supplierBatchCandidates(
          await readState(),
          s.profile,
        ),
      );
    if (path.startsWith("supplier-batch/") && request.method === "POST") {
      // Recheck the current role BEFORE the idempotency cache can return a prior
      // cost summary to a user who has since lost administrative access.
      if (!s.profile.active || s.profile.role !== "admin")
        throw Error("FORBIDDEN");
      const input = await body(request),
        batch = await import("./supplier-batch");
      if (path === "supplier-batch/preview")
        return reply(
          batch.supplierBatchPreview(await readState(), s.profile, input),
        );
      if (path === "supplier-batch/confirm")
        return reply(
          await transact(
            s.profile,
            text(input.operationId, 100),
            input,
            "supplier.batch.confirm",
            text(input.reference, 100),
            (current) => batch.settleSupplierBatch(current, s.profile, input),
          ),
        );
    }
    if (path === "advisor-scenario" && request.method === "GET") {
      const q = new URL(request.url).searchParams;
      return reply(
        (await import("./advisor-scenario")).advisorScenario(
          await readState(),
          s.profile,
          text(q.get("orderId")),
          Number(q.get("basisPoints")),
        ),
      );
    }
    if (path === "business-overview" && request.method === "GET") {
      const params = new URL(request.url).searchParams;
      const to = params.get("to") || new Date().toISOString().slice(0, 10);
      const from =
        params.get("from") ||
        new Date(Date.parse(to) - 29 * 86400000).toISOString().slice(0, 10);
      return reply(
        (await import("./business-overview")).businessOverview(
          await readState(),
          s.profile,
          { from, to },
        ),
      );
    }
    if (path === "purchase-overview" && request.method === "GET")
      return reply(
        (await import("./purchase-journey")).shoppingList(
          await readState(),
          s.profile,
        ),
      );
    if (path === "advanced" && request.method === "GET")
      return reply(
        (await import("./advanced")).advancedPanel(
          await readState(),
          s.profile,
          text(new URL(request.url).searchParams.get("orderId")),
        ),
      );
    if (path === "advanced" && request.method === "POST") {
      const input = await body(request);
      if (
        !input.values ||
        typeof input.values !== "object" ||
        Array.isArray(input.values) ||
        Object.values(input.values).some(
          (v) => typeof v !== "string" || v.length > 20000,
        )
      )
        throw new Error("INVALID_VALUES");
      const operation = {
        orderId: text(input.orderId),
        revision: text(input.revision),
        actionId: text(input.actionId),
        values: input.values as Record<string, string>,
      };
      const { advancedExecute } = await import("./advanced");
      return reply(
        await transact(
          s.profile,
          text(input.operationId, 100),
          input,
          operation.actionId,
          operation.orderId,
          (state) => advancedExecute(state, s.profile, operation),
        ),
      );
    }
    if (path === "panel" && request.method === "GET") {
      const url = new URL(request.url);
      const section = text(url.searchParams.get("section")) as EngineSection;
      if (!sections.has(section)) throw new Error("INVALID_SECTION");
      const state = await readState();
      return reply(
        panelFor(
          state,
          s.profile,
          text(url.searchParams.get("orderId")),
          section,
          url.searchParams.get("question") || undefined,
        ),
      );
    }
    if (path === "execute" && request.method === "POST") {
      const input = await body(request);
      const section = text(input.section) as EngineSection;
      if (!sections.has(section) || section === "advisor")
        throw new Error("FORBIDDEN");
      const values = input.values;
      if (
        !values ||
        typeof values !== "object" ||
        Array.isArray(values) ||
        Object.entries(values).some(
          ([k, v]) =>
            k.length > 100 || typeof v !== "string" || v.length > 4000,
        )
      )
        throw new Error("INVALID_VALUES");
      const operation = {
        orderId: text(input.orderId),
        section,
        actionId: text(input.actionId),
        revision: text(input.revision),
        values: values as Record<string, string>,
      };
      const result = await transact(
        s.profile,
        text(input.operationId, 100),
        input,
        operation.actionId,
        operation.orderId,
        (state) => executeEngine(state, s.profile, operation),
      );
      return reply(result);
    }
    return reply({ error: "NOT_FOUND" }, 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : "ERROR";
    if (message === "UNAUTHORIZED")
      return reply({ error: "جلسة غير صالحة؛ سجلي الدخول مجدداً." }, 401);
    if (
      message.includes("FORBIDDEN") ||
      message.includes("CSRF") ||
      message.includes("ORIGIN")
    )
      return reply({ error: "هذه العملية غير مصرح بها." }, 403);
    if (message === "INTAKE_MEDIA_QUOTA")
      return reply({ error: "INTAKE_MEDIA_QUOTA" }, 429, {
        "Retry-After": "60",
      });
    if (message === "RESOURCE_GATE_UNAVAILABLE")
      return reply({ error: "RESOURCE_GATE_UNAVAILABLE" }, 503, {
        "Retry-After": "60",
      });
    if (message === "RESOURCE_BUSY")
      return reply({ error: "RESOURCE_BUSY" }, 429, { "Retry-After": "60" });
    if (message === "RATE_LIMITED")
      return reply({ error: "محاولات كثيرة؛ انتظري عشر دقائق." }, 429);
    const publicError =
      /^[A-Z_]+$/.test(message) ||
      message.startsWith("أنشئي") ||
      message.startsWith("هذه العملية")
        ? message
        : "تعذر حفظ العملية؛ لم يؤكد الخادم نجاحها.";
    return reply({ error: publicError }, 409);
  }
}
async function extensionImport(request: Request) {
  const origin = request.headers.get("origin") || "";
  if (!/^chrome-extension:\/\/[a-p]{32}$/.test(origin))
    throw new Error("ORIGIN_DENIED");
  const cors = {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply({ error: "METHOD" }, 405, cors);
  try {
    const input = await body(request);
    const token = text(input.grant, 100);
    const payload = validateExtensionPayload(input.payload).fields;
    const state = await readState();
    const grant = state.grants.find((g) => g.tokenHash === hash(token));
    if (!grant || (grant.chromeOrigin && grant.chromeOrigin !== origin))
      throw new Error("INVALID_GRANT");
    assertGrantValid(grant, Date.now());
    const actor = state.data.profiles.find(
      (p) => p.id === grant.actorId && p.active,
    );
    if (!actor) throw new Error("FORBIDDEN");
    const result = await withOperationsActor(actor, () =>
      transact(
        actor,
        grant.grantId,
        { origin, ...input },
        "extension.import",
        grant.orderId,
        (current) => {
          const g = current.grants.find((g) => g.grantId === grant.grantId);
          if (!g || g.used) throw new Error("INVALID_GRANT");
          assertGrantValid(g, Date.now());
          const { order, flow } = getOrder(current, g.orderId);
          if (payload.currency !== order.currency)
            throw new Error("CURRENCY_MISMATCH");
          if (
            payload.unitPriceMinor !== undefined &&
            (typeof payload.unitPriceMinor !== "string" ||
              !/^(0|[1-9][0-9]{0,23})$/.test(payload.unitPriceMinor))
          )
            throw new Error("INVALID_PRICE");
          addAssistantItem(flow, {
            sku: text(payload.sku, 200),
            title: text(payload.title, 200),
            quantity: integer(payload.quantity),
            currency: order.currency,
            ...(payload.supplierOrderRef
              ? {
                  note:
                    "مرجع مورد يدوي غير مؤكد: " +
                    text(payload.supplierOrderRef, 200),
                }
              : {}),
            ...(payload.unitPriceMinor !== undefined
              ? { unitPriceMinor: text(payload.unitPriceMinor, 24) }
              : {}),
          });
          g.used = true;
          g.chromeOrigin = origin;
          return {
            confirmed: true,
            message:
              "حُفظ العنصر في قائمة المساعد على الخادم؛ ليس شراءً أو فاتورة.",
          };
        },
      ),
    );
    return reply(result, 200, cors);
  } catch {
    return reply(
      {
        error:
          "رفض الإقران أو البيانات؛ تحققي من الصلاحية والعملة. لم يؤكد الخادم الحفظ.",
      },
      403,
      cors,
    );
  }
}
