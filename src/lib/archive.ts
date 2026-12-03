import "server-only";
import { adminClient } from "./server";
import { hasConfirmedArchive } from "./media-policy";
export async function archiveMedia(
  path: string,
  caption: string,
): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN,
    chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return false;
  const admin = adminClient();
  const { data: job, error: jobError } = await admin
    .from("media_archive")
    .select("status,attempts")
    .eq("path", path)
    .single();
  if (jobError) return false;
  if (job.status === "sent") return true;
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
    form.append("chat_id", chat);
    form.append("disable_notification", "true");
    form.append("caption", caption.slice(0, 1000));
    form.append("document", data, "asoom-image.jpg");
    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendDocument`,
      { method: "POST", body: form, signal: AbortSignal.timeout(20000) },
    );
    const result = await response.json();
    if (!response.ok || !result.ok)
      throw new Error("Telegram rejected archive");
    const { error: markError } = await admin
      .from("media_archive")
      .update({ status: "sent" })
      .eq("path", path);
    return !markError;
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
      .select("status")
      .eq("path", path)
      .maybeSingle();
    if (!hasConfirmedArchive(archive, archiveError)) continue;
    const { error } = await admin.storage.from("sales-media").remove([path]);
    if (!error) {
      await admin.from("media_gc").delete().eq("path", path);
      removed++;
    }
  }
  return removed;
}
