/** Original bytes and display derivative are separately confirmed in the EXISTING Telegram archive. */
import { perceptualImageHash } from "../intake/image-fingerprint";
import { createHash, randomUUID } from "node:crypto";
import type { OperationsDatabase } from "./database";
import type { Profile } from "../domain";
import type { TelegramConnection } from "../telegram-crypto";
import { telegramRequest, confirmedDocument } from "../telegram-client";
import { confirmedCustomerImage } from "./customer-image";

type Upload = {
  original: Uint8Array;
  thumbnail: Uint8Array;
  mime: string;
  fingerprint: string;
  total: number;
  original_archive_path?: string;
  archived_path?: string;
};
export async function archiveIntakeUpload(
  db: OperationsDatabase,
  requestId: string,
  uploadId: string,
  actor: Profile,
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
): Promise<string> {
  if (!actor.active || actor.role !== "admin") throw Error("FORBIDDEN");
  return archiveUpload(
    db,
    requestId,
    uploadId,
    actor.id,
    connection,
    transport,
  );
}
/** Called only after a customer session has resolved its own request, never with a supplied owner. */
export async function archiveScopedIntakeUpload(
  db: OperationsDatabase,
  requestId: string,
  uploadId: string,
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
) {
  const owner = await db.query<{ customer_id: string }>(
    "select customer_id from intake_requests where id=$1",
    [requestId],
  );
  if (!owner.rows[0]) throw Error("REQUEST_NOT_FOUND");
  return archiveUpload(
    db,
    requestId,
    uploadId,
    owner.rows[0].customer_id,
    connection,
    transport,
  );
}
async function archiveUpload(
  db: OperationsDatabase,
  requestId: string,
  uploadId: string,
  actorId: string,
  connection: TelegramConnection,
  transport: typeof fetch,
): Promise<string> {
  // Each confirmed stage commits independently BEFORE adoption. Retrying a failed order reuses both refs.
  for (const derivative of [false, true]) {
    await db.transaction(async (tx) => {
      const row = await tx.query<Upload>(
        "select original,thumbnail,mime,fingerprint,total,original_archive_path,archived_path from intake_uploads where request_id=$1 and id=$2 and ready=true for update",
        [requestId, uploadId],
      );
      const u = row.rows[0];
      if (!u) throw Error("MEDIA_NOT_FOUND");
      if (
        u.original &&
        (Buffer.from(u.original).length !== u.total ||
          createHash("sha256").update(Buffer.from(u.original)).digest("hex") !==
            u.fingerprint)
      )
        throw Error("ORIGINAL_MEDIA_CHECKSUM_MISMATCH");
      if (u.thumbnail)
        await tx.query(
          "update intake_uploads set image_hash=$1 where request_id=$2 and id=$3",
          [await perceptualImageHash(u.thumbnail), requestId, uploadId],
        );
      const existing = derivative ? u.archived_path : u.original_archive_path;
      if (existing) {
        const ref = await tx.query(
          "select 1 from public.media_archive where path=$1 and status='sent' and file_id is not null and file_unique_id is not null and message_id is not null and bot_id=$2",
          [existing, connection.token.split(":")[0]],
        );
        if (!ref.rows.length) throw Error("ARCHIVE_REFERENCE_UNCONFIRMED");
        return;
      }
      if (
        !u.original ||
        !u.thumbnail ||
        !["image/jpeg", "image/png", "image/webp", "image/heic"].includes(
          u.mime,
        )
      )
        throw Error("MEDIA_NOT_FOUND");
      if (derivative && !u.original_archive_path)
        throw Error("ORIGINAL_ARCHIVE_REQUIRED");
      const bytes = derivative
        ? Buffer.from(u.thumbnail)
        : Buffer.from(u.original);
      const mime = derivative ? "image/jpeg" : u.mime;
      // Legacy item paths are opaque .jpg keys; the original is a separate archive document with its actual MIME/name.
      const path =
        actorId + "/" + randomUUID() + (derivative ? ".jpg" : ".png");
      const form = new FormData();
      form.append("chat_id", connection.chatId);
      const extension = derivative
        ? "jpg"
        : u.mime.split("/")[1].replace("jpeg", "jpg");
      form.append(
        "document",
        new Blob([new Uint8Array(bytes)], { type: mime }),
        `asoom-${derivative ? "display" : "original"}.${extension}`,
      );
      const caption = `ASOOM intake ${derivative ? "display derivative" : "original bytes"} · ${requestId}/${uploadId} · sha256 ${createHash("sha256").update(bytes).digest("hex")} · ref ${path}`;
      form.append("caption", caption);
      form.append("disable_notification", "true");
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
      await tx.query(
        derivative
          ? "update intake_uploads set archived_path=$1 where request_id=$2 and id=$3"
          : "update intake_uploads set original_archive_path=$1 where request_id=$2 and id=$3",
        [path, requestId, uploadId],
      );
      await tx.query(
        "insert into audit(actor,action,target) values($1,$2,$3)",
        [
          actorId,
          derivative
            ? "intake.archive.derivative.confirmed"
            : "intake.archive.original.confirmed",
          path,
        ],
      );
    });
  }
  // A sendDocument receipt is not proof that the archived bytes can be recovered.
  // Keep committed references on readback failure so retries never resend a confirmed stage.
  const pending = (
    await db.query<Upload>(
      "select original,thumbnail,original_archive_path,archived_path from intake_uploads where request_id=$1 and id=$2",
      [requestId, uploadId],
    )
  ).rows[0];
  if (!pending) throw Error("MEDIA_NOT_FOUND");
  for (const original of [true, false]) {
    const expected = original ? pending.original : pending.thumbnail;
    if (!expected) continue; // Already purged by a previous fully verified run.
    const path = original
      ? pending.original_archive_path
      : pending.archived_path;
    if (!path) throw Error("ARCHIVE_REFERENCE_UNCONFIRMED");
    const response = await confirmedCustomerImage(
      db,
      path,
      connection,
      transport,
      { original },
    );
    const recovered = Buffer.from(await response.arrayBuffer());
    if (
      createHash("sha256").update(recovered).digest("hex") !==
      createHash("sha256").update(expected).digest("hex")
    )
      throw Error("ARCHIVE_READBACK_CHECKSUM_MISMATCH");
  }
  // Remove ONLY this upload's temporary bytes after BOTH confirmed documents passed readback.
  await db.transaction(async (tx) => {
    const confirmed = await tx.query(
      "select u.id from intake_uploads u join public.media_archive m on m.path=u.archived_path join public.media_archive o on o.path=u.original_archive_path where u.request_id=$1 and u.id=$2 and m.status='sent' and o.status='sent' and m.file_id is not null and o.file_id is not null and m.file_unique_id is not null and o.file_unique_id is not null and m.message_id is not null and o.message_id is not null and m.bot_id=$3 and o.bot_id=$3 and m.path=$4 and o.path=$5 for update of u",
      [
        requestId,
        uploadId,
        connection.token.split(":")[0],
        pending.archived_path,
        pending.original_archive_path,
      ],
    );
    if (!confirmed.rows.length) throw Error("ARCHIVE_REFERENCE_UNCONFIRMED");
    await tx.query(
      "delete from intake_chunks where request_id=$1 and upload_id=$2",
      [requestId, uploadId],
    );
    await tx.query(
      "update intake_uploads set original=null,thumbnail=null where request_id=$1 and id=$2",
      [requestId, uploadId],
    );
  });
  const result = await db.query<{ archived_path: string }>(
    "select archived_path from intake_uploads where request_id=$1 and id=$2",
    [requestId, uploadId],
  );
  if (!result.rows[0]?.archived_path)
    throw Error("ARCHIVE_REFERENCE_UNCONFIRMED");
  return result.rows[0].archived_path;
}

/** Bounded durable retry includes abandoned/unpriced READY uploads; never delete unconfirmed bytes. */
export async function retryIntakeArchives(
  db: OperationsDatabase,
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
) {
  const row = (
    await db.query<{
      request_id: string;
      id: string;
    }>(`update intake_uploads set archive_next_at=now()+interval '10 minutes',archive_attempts=archive_attempts+1
 where (request_id,id) in (select request_id,id from intake_uploads where ready=true and (original is not null or thumbnail is not null) and archive_next_at<=now() order by archive_next_at limit 1 for update skip locked) returning request_id,id`)
  ).rows[0];
  if (!row) return { processed: 0, confirmed: 0 };
  try {
    await archiveScopedIntakeUpload(
      db,
      row.request_id,
      row.id,
      connection,
      transport,
    );
    return { processed: 1, confirmed: 1 };
  } catch {
    await db.query(
      "update intake_uploads set archive_next_at=now()+interval '1 hour' where request_id=$1 and id=$2",
      [row.request_id, row.id],
    );
    return { processed: 1, confirmed: 0 };
  }
}
