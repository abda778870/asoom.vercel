import sharp from "sharp";
import { createWorkBudget } from "./work-budget";
const decodes = createWorkBudget({
  concurrent: 2,
  perActor: 60,
  windowMs: 60000,
  maxActors: 1024,
});

/** Decode—not just MIME/magic sniffing—before archival. Exact originals are not rewritten. */
export async function decodeRasterPreview(
  bytes: Uint8Array,
  actor: string,
  options: {
    formats?: readonly string[];
    maxPixels?: number;
    width?: number;
    height?: number;
    quality?: number;
  } = {},
) {
  return decodes.run(actor, async () => {
    if (!bytes.byteLength || bytes.byteLength > 20 * 1024 * 1024)
      throw Error("UNSUPPORTED_IMAGE");
    const image = sharp(bytes, {
      limitInputPixels: options.maxPixels || 40000000,
      failOn: "error",
    });
    const meta = await image.metadata();
    if (
      !(options.formats || ["jpeg", "png", "webp"]).includes(
        meta.format || "",
      ) ||
      (meta.pages || 1) > 1
    )
      throw Error("UNSUPPORTED_IMAGE");
    const thumbnail = await image
      .rotate()
      .resize({
        width: options.width || 1000,
        height: options.height || 1000,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: options.quality || 82 })
      .timeout({ seconds: 10 })
      .toBuffer();
    return {
      format: meta.format!,
      mime: meta.format === "heif" ? "image/heic" : "image/" + meta.format,
      thumbnail,
    };
  });
}
