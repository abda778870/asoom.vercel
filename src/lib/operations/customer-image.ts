import { readBoundedResponse } from "../server/bounded-response";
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
    typeof file?.file_path !== "string" ||
    !/^[a-zA-Z0-9_/. -]+$/.test(file.file_path) ||
    file.file_path.includes("..") ||
    (file.file_size !== undefined &&
      (!Number.isSafeInteger(file.file_size) ||
        file.file_size <= 0 ||
        file.file_size > limit))
  )
    throw Error("INVALID_MEDIA");
  let output: Buffer;
  try {
    const r = await transport(
      `https://api.telegram.org/file/bot${connection.token}/${file.file_path.split("/").map(encodeURIComponent).join("/")}`,
      {
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        cache: "no-store",
      },
    );
    if (!r.ok) {
      void r.body?.cancel().catch(() => {});
      throw Error("MEDIA_UNAVAILABLE");
    }
    output = await readBoundedResponse(r, limit);
  } catch (error) {
    // Preserve existing public error codes, never leak a bot URL from transport failures.
    throw Error(
      (error as Error).message === "RESPONSE_BODY_LIMIT"
        ? "MEDIA_TOO_LARGE"
        : "MEDIA_UNAVAILABLE",
    );
  }

  if (
    !output.length ||
    (file.file_size !== undefined && file.file_size !== output.length)
  )
    throw Error("MEDIA_SIZE_MISMATCH");
  return new Response(new Uint8Array(output), {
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
