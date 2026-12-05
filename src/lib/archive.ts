import "server-only";
import { adminClient } from "./server";
import { hasConfirmedArchive } from "./media-policy";
import { readTelegramSettings } from "./telegram-settings";
import { confirmedDocument, telegramRequest } from "./telegram-client";
export async function archiveMedia(
  path: string,
  caption: string,
): Promise<boolean> {
  let connection;
  try {
    connection = (await readTelegramSettings()).connection;
  } catch {
    return false;
  }
  if (!connection) return false;
  const admin = adminClient();
  const { data: job, error: jobError } = await admin
    .from("media_archive")
    .select("status,attempts,file_id,bot_id")
    .eq("path", path)
    .single();
  if (jobError) return false;
  if (job.status === "sent" && job.file_id) {
    if (job.bot_id !== connection.token.split(":")[0]) return false;
    try {
      const check = new FormData();
      check.set("file_id", job.file_id);
      const remote = (await telegramRequest(connection, "getFile", check)) as {
        file_path?: string;
      };
      if (!remote?.file_path) return false;
    } catch {
      return false;
    }
    const { error } = await admin.storage.from("sales-media").remove([path]);
    if (error) return false;
    const { error: markError } = await admin
      .from("media_archive")
      .update({ storage_purged: true })
      .eq("path", path);
    return !markError;
  }
  await admin
    .from("media_archive")
    .update({ attempts: job.attempts + 1 })
    .eq("path", path);
  try {
    const { data, error } = await admin.storage
      .from("sales-media")
      .download(path);
    if (error || !data) throw new Error("Storage download failed");
    const form = new FormData();
    form.append("chat_id", connection.chatId);
    form.append("disable_notification", "true");
    form.append("caption", caption.slice(0, 1000));
    form.append("document", data, "asoom-image.jpg");
    const result = confirmedDocument(
      await telegramRequest(connection, "sendDocument", form),
    );
    const { error: markError } = await admin
      .from("media_archive")
      .update({
        status: "sent",
        file_id: result.document.file_id,
        file_unique_id: result.document.file_unique_id,
        message_id: result.message_id,
        chat_id: connection.chatId,
        bot_id: connection.token.split(":")[0],
        mime_type: "image/jpeg",
      })
      .eq("path", path);
    if (markError) return false;
    // Legacy files only: preserve the same textual reference, then remove the Storage duplicate.
    const { error: removeError } = await admin.storage
      .from("sales-media")
      .remove([path]);
    if (removeError) return false;
    const { error: purgeError } = await admin
      .from("media_archive")
      .update({ storage_purged: true })
      .eq("path", path);
    return !purgeError;
  } catch {
    console.warn("Image archive pending; will retry on next scheduled run.");
    return false;
  }
}
export async function flushGarbage() {
  const admin = adminClient();
  const { data } = await admin.from("media_gc").select("path").limit(50);
  let removed = 0;
  for (const { path } of data || []) {
    const { data: archive, error: archiveError } = await admin
      .from("media_archive")
      .select("status,file_id")
      .eq("path", path)
      .maybeSingle();
    if (!hasConfirmedArchive(archive, archiveError)) continue;
    // A path may be shared/reused by another live OR trashed record. Trash is reversible.
    const [orders, payments] = await Promise.all([
      admin.from("orders").select("id").eq("image", path).limit(1),
      admin.from("payments").select("id").eq("receipt", path).limit(1),
    ]);
    if (
      orders.error ||
      payments.error ||
      orders.data?.length ||
      payments.data?.length
    )
      continue;
    const { error } = await admin.storage.from("sales-media").remove([path]);
    if (!error) {
      await admin.from("media_gc").delete().eq("path", path);
      removed++;
    }
  }
  return removed;
}
