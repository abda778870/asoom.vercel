/** Customer image access is always bound to their authenticated order, never a supplied archive path. */
import type { OperationsDatabase } from "./database";
import type { TelegramConnection } from "../telegram-crypto";
import { telegramRequest } from "../telegram-client";
export async function confirmedCustomerImage(
  db: OperationsDatabase,
  path: string,
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
  options: { original?: boolean } = {},
) {
  const limit = options.original ? 20 * 1024 * 1024 : 2097152;
  const rows = await db.query<{
    file_id: string;
    bot_id: string;
    mime_type: string;
  }>(
    "select file_id,bot_id,mime_type from public.media_archive where path=$1 and status='sent' and file_id is not null",
    [path],
  );
  const media = rows.rows[0];
  if (
    !media ||
    media.bot_id !== connection.token.split(":")[0] ||
    ![
      "image/jpeg",
      "image/png",
      "image/webp",
      ...(options.original ? ["image/heic"] : []),
    ].includes(media.mime_type)
  )
    throw Error("ARCHIVE_REFERENCE_UNCONFIRMED");
  const form = new FormData();
  form.append("file_id", media.file_id);
  const file = (await telegramRequest(
    connection,
    "getFile",
    form,
    transport,
  )) as { file_path?: string; file_size?: number };
  if (
    !file.file_path ||
    !/^[a-zA-Z0-9_/. -]+$/.test(file.file_path) ||
    file.file_path.includes("..") ||
    (file.file_size && file.file_size > limit)
  )
    throw Error("INVALID_MEDIA");
  const r = await transport(
    `https://api.telegram.org/file/bot${connection.token}/${file.file_path.split("/").map(encodeURIComponent).join("/")}`,
    {
      redirect: "error",
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    },
  );
  if (!r.ok || Number(r.headers.get("content-length")) > limit)
    throw Error("MEDIA_UNAVAILABLE");
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = r.body?.getReader();
  if (!reader) throw Error("MEDIA_UNAVAILABLE");
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        throw Error("MEDIA_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const output = Buffer.concat(chunks);
  return new Response(output, {
    headers: {
      "Content-Type": media.mime_type,
      "Cache-Control": "no-store, private",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      ...(options.original
        ? { "Content-Disposition": 'attachment; filename="original-image"' }
        : {}),
    },
  });
}
