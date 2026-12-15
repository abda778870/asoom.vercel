import "server-only";
import { adminClient } from "./server";
import { readTelegramSettings } from "./telegram-settings";
import { archiveLegacyMedia, flushLegacyGarbage } from "./legacy-media-archive";

export async function archiveMedia(
  path: string,
  caption: string,
): Promise<boolean> {
  try {
    const { connection } = await readTelegramSettings();
    if (!connection) return false;
    return await archiveLegacyMedia(adminClient(), connection, path, caption);
  } catch {
    return false;
  }
}

export async function flushGarbage() {
  try {
    const { connection } = await readTelegramSettings();
    if (!connection) return 0;
    return await flushLegacyGarbage(adminClient(), connection);
  } catch {
    return 0;
  }
}
