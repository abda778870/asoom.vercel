/** Private proof bytes: actual image validation, confirmed original+display archive, no payment side effect. */
import { decodeRasterPreview } from "../server/raster-image";
import { readBoundedResponse } from "../server/bounded-response";
import { createHash } from "node:crypto";
import { operationsDb, readState, type State } from "./store";
import { operationsContext } from "./production-context";
import { confirmedCustomerImage } from "./customer-image";
import { telegramRequest, confirmedDocument } from "../telegram-client";
import { verifyArchivedBytes } from "../telegram-file-verification";
import type { OperationsQuery } from "./database";
import type { TelegramConnection } from "../telegram-crypto";
export const proofId = (id: string) => {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      id,
    )
  )
    throw Error("INVALID_PROOF_ID");
  return id;
};
export async function archiveProofBytes(
  tx: OperationsQuery,
  connection: TelegramConnection,
  path: string,
  bytes: Buffer,
  mime: string,
  transport: typeof fetch = fetch,
) {
  // Serialize only this opaque archive key, not the original business lifecycle.
  await tx.query("select pg_advisory_xact_lock(731904823, hashtext($1))", [
    path,
  ]);
  const previous = await tx.query(
    "select 1 from public.media_archive where path=$1 and status='sent' and file_id is not null and file_unique_id is not null and message_id is not null and bot_id=$2",
    [path, connection.token.split(":")[0]],
  );
  if (previous.rows.length) return;
  const form = new FormData();
  form.append("chat_id", connection.chatId);
  form.append(
    "document",
    new Blob([new Uint8Array(bytes)], { type: mime }),
    path.endsWith(".jpg")
      ? "proof-display.jpg"
      : "proof-original." + mime.split("/")[1],
  );
  form.append("disable_notification", "true");
  const caption = `ASOOM private transfer proof · ref ${path} · sha256 ${createHash("sha256").update(bytes).digest("hex")}`;
  form.append("caption", caption);
  const result = confirmedDocument(
    await telegramRequest(connection, "sendDocument", form, transport),
  );
  if (
    result.document.file_size !== undefined &&
    result.document.file_size !== bytes.length
  )
    throw Error("TELEGRAM_FILE_SIZE_MISMATCH");
  await tx.query(
    "insert into public.media_archive(path,caption,status,attempts,file_id,file_unique_id,message_id,chat_id,bot_id,storage_purged,mime_type,purpose) values($1,$2,'sent',1,$3,$4,$5,$6,$7,true,$8,'attachment')",
    [
      path,
      caption,
      result.document.file_id,
      result.document.file_unique_id,
      result.message_id,
      connection.chatId,
      connection.token.split(":")[0],
      mime,
    ],
  );
}
export async function saveCustomerProofImage(
  request: Request,
  orderId: string,
  uploadId: string,
  customerId: string,
) {
  proofId(uploadId);
  if (!request.body) throw Error("INVALID_MEDIA");
  let original: Buffer;
  try {
    original = await readBoundedResponse(
      new Response(request.body, { headers: request.headers }),
      2 * 1024 * 1024,
      15000,
    );
  } catch {
    throw Error("PROOF_LIMIT_2MB");
  }
  const { thumbnail: derivative, format } = await decodeRasterPreview(
    original,
    customerId,
    { maxPixels: 24e6, width: 1400, height: 2000, quality: 85 },
  );
  const fingerprint = createHash("sha256").update(original).digest("hex");
  // Keep the original media-ticket UUID/UUID contract, without borrowing an admin identity.
  const key = (kind: string) => {
    const h = createHash("sha256")
      .update(`${orderId}:${uploadId}:${fingerprint}:${kind}`)
      .digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
  };
  const path = `${orderId}/${key("display")}.jpg`,
    originalPath = `${orderId}/${key("original")}.png`;
  const current = await readState();
  const currentOrder = current.data.orders.find(
    (o) => o.id === orderId && o.customerId === customerId,
  );
  const currentFlow = current.flows[orderId];
  if (!currentOrder || !currentFlow?.approved) throw Error("FORBIDDEN");
  const uploaded = currentFlow.proofImages?.[uploadId];
  if (uploaded) {
    if (uploaded.sha256 !== fingerprint) throw Error("OPERATION_REUSED");
    return { confirmed: true, imageId: uploadId };
  }
  if (Object.keys(currentFlow.proofImages || {}).length >= 50)
    throw Error("PROOF_UPLOAD_LIMIT");
  const db = await operationsDb();
  const production = !!operationsContext();
  const connection = production
    ? (await (await import("../telegram-settings")).readTelegramSettings())
        .connection
    : undefined;
  if (production && !connection)
    throw Error("ORIGINAL_TELEGRAM_ARCHIVE_REQUIRED");
  // Original and derivative confirmations commit separately; a retry reuses a confirmed original.
  if (connection)
    for (const display of [false, true])
      await db.transaction((tx) =>
        archiveProofBytes(
          tx,
          connection,
          display ? path : originalPath,
          display ? derivative : original,
          "image/" + (display ? "jpeg" : format),
        ),
      );
  // Both references commit before read-back; retries reuse them even when Telegram is unavailable.
  // Do not tell the customer to discard the selected image until original AND display bytes match.
  if (connection) {
    await verifyArchivedBytes(db, connection, originalPath, original);
    await verifyArchivedBytes(db, connection, path, derivative);
  }
  return db.transaction(async (tx) => {
    const state = (
      await tx.query<{ body: State }>(
        "select body from workspace where id=1 for update",
      )
    ).rows[0].body;
    const order = state.data.orders.find(
      (o) => o.id === orderId && o.customerId === customerId,
    );
    const flow = state.flows[orderId];
    if (!order || !flow?.approved) throw Error("FORBIDDEN");
    const existing = flow.proofImages?.[uploadId];
    if (existing) {
      if (existing.sha256 !== fingerprint) throw Error("OPERATION_REUSED");
      return { confirmed: true, imageId: uploadId };
    }
    if (Object.keys(flow.proofImages || {}).length >= 50)
      throw Error("PROOF_UPLOAD_LIMIT");
    if (!production) {
      await tx.query(
        "insert into private_media(path,actor,bytes) values($1,$2,$3) on conflict do nothing",
        [path, `customer:${customerId}`, derivative],
      );
      await tx.query(
        "insert into private_media(path,actor,bytes) values($1,$2,$3) on conflict do nothing",
        [originalPath, `customer:${customerId}`, original],
      );
    }
    (flow.proofImages ??= {})[uploadId] = {
      path,
      originalPath,
      sha256: fingerprint,
      at: new Date().toISOString(),
    };
    state.revision++;
    await tx.query("update workspace set body=$1 where id=1", [
      JSON.stringify(state),
    ]);
    await tx.query("insert into audit(actor,action,target) values($1,$2,$3)", [
      `customer:${customerId}`,
      "customer.proof-image.confirmed",
      orderId,
    ]);
    return { confirmed: true, imageId: uploadId };
  });
}
export async function proofImageResponse(
  state: State,
  orderId: string,
  imageId: string,
) {
  const image = state.flows[orderId]?.proofImages?.[proofId(imageId)];
  if (!image) throw Error("MEDIA_NOT_FOUND");
  const db = await operationsDb();
  if (operationsContext()) {
    const { connection } = await (
      await import("../telegram-settings")
    ).readTelegramSettings();
    if (!connection) throw Error("ORIGINAL_TELEGRAM_ARCHIVE_REQUIRED");
    return confirmedCustomerImage(db, image.path, connection);
  }
  const bytes = (
    await db.query<{ bytes: Uint8Array }>(
      "select bytes from private_media where path=$1",
      [image.path],
    )
  ).rows[0]?.bytes;
  if (!bytes) throw Error("MEDIA_NOT_FOUND");
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
