import sharp from "sharp";
export async function perceptualImageHash(bytes: Uint8Array) {
  const data = await sharp(bytes, { limitInputPixels: 40e6 })
    .rotate()
    .resize(9, 8, { fit: "fill" })
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer();
  let bits = BigInt(0);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      bits = bits * BigInt(2) + BigInt(data[y * 9 + x] > data[y * 9 + x + 1]);
  return bits.toString(16).padStart(16, "0");
}
