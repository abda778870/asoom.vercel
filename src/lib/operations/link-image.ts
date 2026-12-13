/** Link images enter exactly the same temporary -> confirmed Telegram -> metadata-only lifecycle. */
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { fetchProductImage } from "../intake/link-analysis";
import { perceptualImageHash } from "../intake/image-fingerprint";
import type { OperationsDatabase } from "./database";
import type { TelegramConnection } from "../telegram-crypto";
import { archiveScopedIntakeUpload } from "./intake-archive";
export async function archiveLinkImage(
  db: OperationsDatabase,
  requestId: string,
  itemId: string,
  url: string,
  connection: TelegramConnection,
  transport: typeof fetch = fetch,
) {
  // Serialize adoption of one image without holding a DB lock during public CDN requests.
  const bytes = await fetchProductImage(url, transport),
    image = sharp(bytes, { limitInputPixels: 40000000, failOn: "error" }),
    meta = await image.metadata();
  if (
    !["jpeg", "png", "webp"].includes(meta.format || "") ||
    (meta.pages || 1) > 1
  )
    throw Error("UNSUPPORTED_IMAGE");
  const thumbnail = await image
    .rotate()
    .resize({
      width: 1000,
      height: 1000,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 82 })
    .toBuffer();
  const hash = await perceptualImageHash(thumbnail),
    id = randomUUID();
  const chosen = await db.transaction(async (tx) => {
    const item = (
      await tx.query<{ body: { uploadId?: string } }>(
        "select body from intake_items where request_id=$1 and id=$2 for update",
        [requestId, itemId],
      )
    ).rows[0];
    if (!item) throw Error("ITEM_NOT_FOUND");
    if (item.body.uploadId) return item.body.uploadId;
    await tx.query(
      "insert into intake_uploads(id,request_id,fingerprint,total,mime,ready,original,thumbnail,image_hash) values($1,$2,$3,$4,$5,true,$6,$7,$8)",
      [
        id,
        requestId,
        createHash("sha256").update(bytes).digest("hex"),
        bytes.length,
        "image/" + meta.format,
        bytes,
        thumbnail,
        hash,
      ],
    );
    await tx.query(
      "update intake_items set body=$1 where request_id=$2 and id=$3",
      [JSON.stringify({ ...item.body, uploadId: id }), requestId, itemId],
    );
    return id;
  });
  await archiveScopedIntakeUpload(db, requestId, chosen, connection, transport);
  const stored = (
    await db.query<{ image_hash: string }>(
      "select image_hash from intake_uploads where request_id=$1 and id=$2",
      [requestId, chosen],
    )
  ).rows[0];
  return { uploadId: chosen, imageHash: stored.image_hash };
}
