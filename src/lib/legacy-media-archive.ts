import type { SupabaseClient } from "@supabase/supabase-js";
import type { TelegramConnection } from "./telegram-crypto";
import { confirmedDocument, telegramRequest } from "./telegram-client";
import {
  LEGACY_ARCHIVE_BYTE_LIMIT,
  verifyTelegramDocument,
} from "./telegram-file-verification";
import { hasConfirmedArchive } from "./media-policy";

type Archive = {
  status: string;
  attempts?: number;
  file_id?: string | null;
  bot_id?: string | null;
};

/** Existing Storage objects are temporary duplicates; archive rows and Telegram files are NEVER deleted. */
async function purgeVerifiedDuplicate(
  admin: SupabaseClient,
  connection: TelegramConnection,
  path: string,
  archive: Archive,
  transport: typeof fetch,
  source?: Uint8Array,
): Promise<boolean> {
  if (
    !hasConfirmedArchive(archive, null) ||
    archive.bot_id !== connection.token.split(":")[0]
  )
    return false;
  let bytes = source;
  if (!bytes) {
    const { data, error } = await admin.storage
      .from("sales-media")
      .download(path);
    // Missing/unreadable source is NOT evidence of a safe purge.
    if (error || !data || !data.size || data.size > LEGACY_ARCHIVE_BYTE_LIMIT)
      return false;
    bytes = new Uint8Array(await data.arrayBuffer());
  }
  await verifyTelegramDocument(connection, archive.file_id!, bytes, transport);
  const { error } = await admin.storage.from("sales-media").remove([path]);
  if (error) return false;
  const { error: markError } = await admin
    .from("media_archive")
    .update({ storage_purged: true })
    .eq("path", path);
  return !markError;
}

export async function archiveLegacyMedia(
  admin: SupabaseClient,
  connection: TelegramConnection,
  path: string,
  caption: string,
  transport: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const { data: job, error: jobError } = await admin
      .from("media_archive")
      .select("status,attempts,file_id,bot_id")
      .eq("path", path)
      .single();
    if (jobError || !job) return false;
    // Reuse committed references on retries; do not resend because a read-back failed.
    if (job.status === "sent")
      return await purgeVerifiedDuplicate(
        admin,
        connection,
        path,
        job,
        transport,
      );
    const { error: attemptError } = await admin
      .from("media_archive")
      .update({ attempts: (job.attempts || 0) + 1 })
      .eq("path", path);
    if (attemptError) return false;
    const { data, error } = await admin.storage
      .from("sales-media")
      .download(path);
    if (error || !data || !data.size || data.size > LEGACY_ARCHIVE_BYTE_LIMIT)
      return false;
    const bytes = new Uint8Array(await data.arrayBuffer());
    const form = new FormData();
    form.set("chat_id", connection.chatId);
    form.set("disable_notification", "true");
    form.set("caption", caption.slice(0, 1000));
    form.set("document", data, "asoom-image.jpg");
    const result = confirmedDocument(
      await telegramRequest(connection, "sendDocument", form, transport),
    );
    if (
      result.document.file_size !== undefined &&
      result.document.file_size !== bytes.byteLength
    )
      return false;
    const archive = {
      status: "sent",
      file_id: result.document.file_id,
      file_unique_id: result.document.file_unique_id,
      message_id: result.message_id,
      chat_id: connection.chatId,
      bot_id: connection.token.split(":")[0],
      mime_type: data.type || "image/jpeg",
    };
    const { error: markError } = await admin
      .from("media_archive")
      .update(archive)
      .eq("path", path);
    if (markError) return false;
    return await purgeVerifiedDuplicate(
      admin,
      connection,
      path,
      archive,
      transport,
      bytes,
    );
  } catch {
    return false;
  }
}

export async function flushLegacyGarbage(
  admin: SupabaseClient,
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
): Promise<number> {
  const { data, error } = await admin.from("media_gc").select("path").limit(50);
  if (error) return 0;
  let removed = 0;
  for (const { path } of data || []) {
    try {
      const { data: archive, error: archiveError } = await admin
        .from("media_archive")
        .select("status,file_id,bot_id")
        .eq("path", path)
        .maybeSingle();
      if (!archive || !hasConfirmedArchive(archive, archiveError)) continue;
      // Trash is reversible. Shared references in live OR trashed records retain their metadata.
      const referenced = await admin.rpc("media_path_in_use", {
        media_path: path,
      });
      if (referenced.error || referenced.data !== false) continue;
      if (
        !(await purgeVerifiedDuplicate(
          admin,
          connection,
          path,
          archive,
          transport,
        ))
      )
        continue;
      const { error: queueError } = await admin
        .from("media_gc")
        .delete()
        .eq("path", path);
      if (!queueError) removed++;
    } catch {
      // A failed read-back never removes the queue entry or authorizes another send.
    }
  }
  return removed;
}
