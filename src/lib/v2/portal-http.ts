import type { PrivateUploads } from "./private-uploads";
import { UUID_ANY } from "./order-line";
import { canonicalJson } from "./legacy-line-preview";
import {
  DraftError,
  intakeState,
  type DraftLine,
  type Intake,
  type SalesDraft,
  type SqlQuery,
} from "./intake-drafts";
import {
  PortalSecurity,
  PortalError,
  tokenHash,
  type PortalContext,
} from "./portal-security";
export const PORTAL_COOKIE = "__Host-asoom-v2";
export type PortalDraftDto = {
  id: string;
  revision: number;
  status: string;
  rawText: string;
  capabilities: string[];
  imageIds: string[];
  intake: { name: string; opensAt: string; closesAt: string; state: string };
  lines: {
    id: string;
    name?: string | null;
    details?: string | null;
    size?: string | null;
    color?: string | null;
    sku?: string | null;
    quantity?: number | null;
    imageIds: string[];
  }[];
};
export interface PrivateFixtureMedia {
  read(reference: string): Promise<Uint8Array>;
}
const headers = () =>
  new Headers({
    "Cache-Control": "no-store, private",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  });
function json(data: unknown, status = 200) {
  const h = headers();
  h.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { status, headers: h });
}
function keys(
  value: unknown,
  allowed: string[],
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !allowed.includes(k))
  )
    throw new PortalError("INVALID");
}
function cookie(request: Request) {
  const values = (request.headers.get("cookie") || "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x.startsWith(PORTAL_COOKIE + "="));
  if (values.length !== 1) throw new PortalError("DENIED");
  return values[0].slice(PORTAL_COOKIE.length + 1);
}
async function bytesBody(request: Request, limit: number) {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))
    throw new PortalError("INVALID");
  if (!request.body) throw new PortalError("INVALID");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new PortalError("INVALID");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
async function body(request: Request, limit: number) {
  if (
    !/^application\/json(?:;|$)/i.test(
      request.headers.get("content-type") || "",
    )
  )
    throw new PortalError("INVALID");
  const bytes = await bytesBody(request, limit);
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    ) as unknown;
  } catch {
    throw new PortalError("INVALID");
  }
}
export class PortalHttp {
  constructor(
    readonly security: PortalSecurity,
    private readonly media: PrivateFixtureMedia,
    private readonly uploads?: PrivateUploads,
  ) {}
  private async dto(
    tx: SqlQuery,
    context: PortalContext,
    draft: SalesDraft,
  ): Promise<PortalDraftDto> {
    const row = (
      await tx.query<{ payload: Intake }>(
        "select payload from v2_isolated.intakes where id=$1",
        [draft.intakeId],
      )
    ).rows[0];
    if (!row) throw new PortalError("NOT_FOUND");
    const refs = (
      await tx.query<{ id: string; line_id: string | null }>(
        "select id,line_id from v2_isolated.portal_media where request_id=$1",
        [draft.id],
      )
    ).rows;
    return {
      id: draft.id,
      revision: draft.revision,
      status: draft.status,
      rawText: draft.rawText,
      capabilities: [...context.capabilities],
      imageIds: context.capabilities.includes("media")
        ? refs.filter((x) => x.line_id === null).map((x) => x.id)
        : [],
      intake: {
        name: row.payload.name,
        opensAt: row.payload.opensAt,
        closesAt: row.payload.closesAt,
        state: intakeState(row.payload, this.security.serverNow()),
      },
      lines: draft.lines.map((line) => ({
        id: line.id,
        ...Object.fromEntries(
          ["name", "details", "size", "color", "sku", "quantity"]
            .filter((k) => Object.hasOwn(line, k))
            .map((k) => [k, line[k as keyof DraftLine]]),
        ),
        imageIds: context.capabilities.includes("media")
          ? refs.filter((x) => x.line_id === line.id).map((x) => x.id)
          : [],
      })),
    };
  }
  async handle(
    request: Request,
    transport: { clientIdentity: string },
  ): Promise<Response> {
    try {
      const url = new URL(request.url),
        method = request.method.toUpperCase();
      if (url.origin !== this.security.policy.origin || url.search || url.hash)
        throw new PortalError("INVALID");
      if (request.headers.get("sec-fetch-site") === "cross-site")
        throw new PortalError("DENIED");
      if (!["GET", "POST", "PATCH", "DELETE"].includes(method))
        return json({ error: { code: "METHOD" } }, 405);
      if (
        method !== "GET" &&
        request.headers.get("origin") !== this.security.policy.origin
      )
        throw new PortalError("DENIED");
      const path = url.pathname;
      // Separate committed request limits also count rejected writes, not only successful transactions.
      // Do not trap security logout, or bind a fresh login to a previous request's cookie.
      if (!(method === "DELETE" && path === "/api/portal/session")) {
        let candidate: string | null = null;
        if (!(method === "POST" && path === "/api/portal/session")) {
          try {
            candidate = cookie(request);
          } catch {}
        }
        await this.security.limitRequest(transport.clientIdentity, candidate);
      }
      if (method === "POST" && path === "/api/portal/session") {
        const data = await body(request, this.security.policy.maxBodyBytes);
        keys(data, ["token", "pin"]);
        const result = await this.security.exchange(
          data.token as string,
          (data.pin ?? null) as string | null,
          transport.clientIdentity,
        );
        const response = json({
          csrf: result.csrf,
          requestId: result.requestId,
        });
        response.headers.set(
          "Set-Cookie",
          `${PORTAL_COOKIE}=${result.session}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${Math.max(1, Math.floor((result.expiresAt - this.security.serverNow()) / 1000))}`,
        );
        return response;
      }
      const session = cookie(request);
      if (method === "POST" && path === "/api/portal/session/resume") {
        const data = await body(request, this.security.policy.maxBodyBytes);
        keys(data, []);
        return json(await this.security.resume(session));
      }
      const csrf = request.headers.get("x-asoom-csrf");
      if (method === "DELETE" && path === "/api/portal/session") {
        const result = await this.security.logout(session, csrf || "");
        const response = json(result);
        response.headers.set(
          "Set-Cookie",
          `${PORTAL_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
        );
        return response;
      }
      if (
        path === "/api/portal/uploads" ||
        path.startsWith("/api/portal/uploads/")
      ) {
        const uploads = this.uploads;
        if (!uploads) return json({ error: { code: "NOT_FOUND" } }, 404);
        if (method === "GET" && path === "/api/portal/uploads") {
          if (request.headers.get("x-asoom-portal") !== "1")
            throw new PortalError("DENIED");
          return await this.security.withSession(
            session,
            ["read", "media"],
            null,
            false,
            async (tx, c) => json(await uploads.list(tx, c)),
          );
        }
        if (method !== "POST") return json({ error: { code: "METHOD" } }, 405);
        return await this.security.withSession(
          session,
          ["edit", "media"],
          csrf,
          true,
          async (tx, c) => {
            if (path === "/api/portal/uploads")
              return json(
                await uploads.begin(tx, c, await body(request, 8192)),
              );
            const binary =
              /^\/api\/portal\/uploads\/([0-9a-f-]+)\/content$/i.exec(path);
            if (binary) {
              const type = request.headers.get("content-type");
              if (!["image/png", "image/jpeg"].includes(type || ""))
                throw new PortalError("INVALID");
              const revision = request.headers.get("x-asoom-revision");
              if (!revision || !/^\d+$/.test(revision))
                throw new PortalError("INVALID");
              return json(
                await uploads.confirm(
                  tx,
                  c,
                  binary[1],
                  Number(revision),
                  await bytesBody(request, uploads.policy.maxFileBytes),
                  type!,
                ),
              );
            }
            if (path === "/api/portal/uploads/summary") {
              const data = await body(request, 1024);
              keys(data, ["batchId"]);
              return json(await uploads.summary(tx, c, data.batchId as string));
            }
            return json({ error: { code: "NOT_FOUND" } }, 404);
          },
        );
      }
      if (method === "GET" && path.startsWith("/api/portal/media/")) {
        const id = path.slice("/api/portal/media/".length);
        if (!UUID_ANY.test(id)) throw new PortalError("NOT_FOUND");
        return await this.security.withSession(
          session,
          ["read", "media"],
          null,
          false,
          async (tx, context) => {
            const row = (
              await tx.query<{
                private_reference: string;
                mime: string;
                bytes: number;
              }>(
                "select private_reference,mime,bytes from v2_isolated.portal_media where id=$1 and request_id=$2",
                [id, context.requestId],
              )
            ).rows[0];
            if (!row) throw new PortalError("NOT_FOUND");
            const bytes = await this.media.read(row.private_reference);
            await this.uploads?.verifyRead(tx, context, id, bytes);
            const png =
              bytes.length >= 8 &&
              [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v);
            const jpg =
              bytes.length >= 3 &&
              bytes[0] === 255 &&
              bytes[1] === 216 &&
              bytes[2] === 255;
            if (
              bytes.length !== row.bytes ||
              (row.mime === "image/png" ? !png : !jpg)
            )
              throw new PortalError("NOT_FOUND");
            const h = headers();
            h.set("Content-Type", row.mime);
            h.set(
              "Content-Disposition",
              `inline; filename="${id}.${png ? "png" : "jpg"}"`,
            );
            return new Response(new Uint8Array(bytes).buffer, { headers: h });
          },
        );
      }
      if (path !== "/api/portal/request" && path !== "/api/portal/submit")
        return json({ error: { code: "NOT_FOUND" } }, 404);
      if (method === "GET" && path === "/api/portal/request") {
        if (request.headers.get("x-asoom-portal") !== "1")
          throw new PortalError("DENIED");
        return await this.security.withSession(
          session,
          ["read"],
          null,
          false,
          async (tx, context) =>
            json(
              await this.dto(
                tx,
                context,
                await this.security
                  .draftService(tx, context)
                  .readDraft(context.requestId),
              ),
            ),
        );
      }
      if (
        (method === "PATCH" && path === "/api/portal/request") ||
        (method === "POST" && path === "/api/portal/submit")
      ) {
        const data = await body(request, this.security.policy.maxBodyBytes);
        keys(
          data,
          method === "PATCH"
            ? ["expectedRevision", "operationId", "rawText", "lines"]
            : ["expectedRevision", "operationId"],
        );
        if (
          !Number.isInteger(data.expectedRevision) ||
          (data.expectedRevision as number) < 1 ||
          typeof data.operationId !== "string" ||
          !UUID_ANY.test(data.operationId)
        )
          throw new PortalError("INVALID");
        return await this.security.withSession(
          session,
          [method === "PATCH" ? "edit" : "submit"],
          csrf,
          true,
          async (tx, context) => {
            const inputHash = tokenHash(canonicalJson({ method, path, data }));
            const cached = (
              await tx.query<{ input_hash: string; result: PortalDraftDto }>(
                "select input_hash,result from v2_isolated.portal_commands where session_id=$1 and operation_id=$2",
                [context.sessionId, data.operationId],
              )
            ).rows[0];
            if (cached) {
              if (cached.input_hash !== inputHash)
                throw new DraftError("OPERATION_REUSED");
              return json(cached.result);
            }
            const service = this.security.draftService(tx, context),
              meta = {
                operationId: data.operationId as string,
                reason:
                  method === "PATCH"
                    ? "Customer draft edit"
                    : "Customer submitted draft",
              };
            let result: SalesDraft;
            if (method === "PATCH") {
              if (
                !Array.isArray(data.lines) ||
                data.lines.length > 100 ||
                typeof data.rawText !== "string"
              )
                throw new PortalError("INVALID");
              await service.readDraft(context.requestId); // lock/check request before rebuilding its edit
              const previousLines = (
                await tx.query<{ payload: DraftLine }>(
                  "select payload from v2_isolated.request_lines where request_id=$1",
                  [context.requestId],
                )
              ).rows;
              const lines: DraftLine[] = data.lines.map((raw: unknown) => {
                keys(raw, [
                  "id",
                  "name",
                  "details",
                  "size",
                  "color",
                  "sku",
                  "quantity",
                ]);
                if (typeof raw.id !== "string" || !UUID_ANY.test(raw.id))
                  throw new PortalError("INVALID");
                const lineId = raw.id.toLowerCase();
                const prior = previousLines.find(
                  (x) => x.payload.id.toLowerCase() === lineId,
                )?.payload;
                return {
                  ...raw,
                  id: lineId,
                  orderId: context.requestId,
                  ownerId: context.ownerId,
                  source: "customer-draft",
                  revision: 1,
                  images: prior?.images ?? [],
                } as DraftLine;
              });
              result = await service.saveDraft(
                context.requestId,
                data.expectedRevision as number,
                { rawText: data.rawText, lines },
                meta,
              );
            } else {
              await this.uploads?.assertReady(tx, context);
              result = await service.transition(
                context.requestId,
                data.expectedRevision as number,
                "submitted",
                meta,
              );
            }
            const dto = await this.dto(tx, context, result);
            await tx.query(
              "insert into v2_isolated.portal_commands(session_id,operation_id,input_hash,result) values($1,$2,$3,$4)",
              [
                context.sessionId,
                data.operationId,
                inputHash,
                JSON.stringify(dto),
              ],
            );
            return json(dto);
          },
        );
      }
      return json({ error: { code: "METHOD" } }, 405);
    } catch (error) {
      if (error instanceof PortalError) {
        const status =
          error.code === "LIMITED"
            ? 429
            : error.code === "INVALID"
              ? 400
              : error.code === "NOT_FOUND"
                ? 404
                : 403;
        const response = json(
          {
            error: {
              code:
                error.code === "MINT_RETRY_ROTATE_REQUIRED"
                  ? "DENIED"
                  : error.code,
            },
          },
          status,
        );
        if (status === 429)
          response.headers.set(
            "Retry-After",
            String(
              Math.ceil(
                (error.retryAfterMs ?? this.security.policy.attemptWindowMs) /
                  1000,
              ),
            ),
          );
        return response;
      }
      if (error instanceof DraftError) {
        const status =
          error.code === "NOT_FOUND"
            ? 404
            : error.code === "FORBIDDEN"
              ? 403
              : error.code === "CONFLICT" || error.code === "OPERATION_REUSED"
                ? 409
                : error.code === "CLOSED" || error.code === "STATE"
                  ? 409
                  : 400;
        return json({ error: { code: error.code } }, status);
      }
      // Never log or echo request bodies, bearer tokens, SQL, private refs or raw exceptions.
      return json({ error: { code: "UNAVAILABLE" } }, 503);
    }
  }
}
