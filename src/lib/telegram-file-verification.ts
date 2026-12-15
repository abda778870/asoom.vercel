import { createHash, timingSafeEqual } from "node:crypto";
import type { TelegramConnection } from "./telegram-crypto";
import { telegramRequest } from "./telegram-client";
import { readBoundedResponse } from "./server/bounded-response";

export const LEGACY_ARCHIVE_BYTE_LIMIT = 20 * 1024 * 1024;

type ArchiveReader = {
  query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
};

/** Read the committed reference rather than resending an already acknowledged document. */
export async function verifyArchivedBytes(
  db: ArchiveReader,
  connection: TelegramConnection,
  path: string,
  bytes: Uint8Array,
  transport: typeof fetch = fetch,
) {
  const reference = await db.query<{ file_id: string; bot_id: string }>(
    "select file_id,bot_id from public.media_archive where path=$1 and status='sent' and file_id is not null",
    [path],
  );
  const archive = reference.rows[0];
  if (!archive || archive.bot_id !== connection.token.split(":")[0])
    throw Error("ARCHIVE_READBACK_UNCONFIRMED");
  await verifyTelegramDocument(connection, archive.file_id, bytes, transport);
}

/** A send acknowledgement/getFile alone never authorizes removal of the last local copy. */
export async function verifyTelegramDocument(
  connection: TelegramConnection,
  fileId: string,
  expected: Uint8Array,
  transport: typeof fetch = fetch,
): Promise<void> {
  try {
    if (
      !/^[A-Za-z0-9_-]{5,512}$/.test(fileId) ||
      !expected.byteLength ||
      expected.byteLength > LEGACY_ARCHIVE_BYTE_LIMIT
    )
      throw Error();
    const form = new FormData();
    form.set("file_id", fileId);
    const file = (await telegramRequest(
      connection,
      "getFile",
      form,
      transport,
    )) as {
      file_path?: unknown;
      file_size?: unknown;
    };
    if (
      typeof file?.file_path !== "string" ||
      !/^[a-zA-Z0-9_/. -]+$/.test(file.file_path) ||
      file.file_path.includes("..") ||
      file.file_path.startsWith("/") ||
      (file.file_size !== undefined && file.file_size !== expected.byteLength)
    )
      throw Error();
    const response = await transport(
      `https://api.telegram.org/file/bot${connection.token}/${file.file_path.split("/").map(encodeURIComponent).join("/")}`,
      {
        redirect: "error",
        signal: AbortSignal.timeout(20000),
        cache: "no-store",
      },
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw Error();
    }
    // Exact source size is a stricter bound than the global Telegram download limit.
    const actual = await readBoundedResponse(response, expected.byteLength);
    if (
      actual.length !== expected.byteLength ||
      !timingSafeEqual(
        createHash("sha256").update(actual).digest(),
        createHash("sha256").update(expected).digest(),
      )
    )
      throw Error();
  } catch {
    // Never propagate a provider error/URL containing the bot token or chat details.
    throw Error("ARCHIVE_READBACK_UNCONFIRMED");
  }
}
