// Self-host the locked, free OCR runtime/models; never send customer photos to a third party.
import { mkdir, copyFile, readdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
const target = resolve("public/ocr-assets");
await mkdir(target, { recursive: true });
async function atomicCopy(source, destination) {
  const temporary = destination + "." + process.pid + ".tmp";
  await copyFile(source, temporary);
  await rename(temporary, destination);
}
await atomicCopy(
  "node_modules/tesseract.js/LICENSE.md",
  target + "/TESSERACT-LICENSE.txt",
);
await atomicCopy(
  "node_modules/tesseract.js-core/LICENSE",
  target + "/CORE-LICENSE.txt",
);

await atomicCopy(
  "node_modules/tesseract.js/dist/worker.min.js",
  target + "/worker.min.js",
);
for (const file of await readdir("node_modules/tesseract.js-core")) {
  if (/^tesseract-core.*\.(js|wasm)$/.test(file))
    await atomicCopy(
      "node_modules/tesseract.js-core/" + file,
      target + "/" + file,
    );
}
for (const lang of ["eng", "ara"])
  await atomicCopy(
    `node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`,
    target + `/${lang}.traineddata.gz`,
  );
console.log(
  "Local OCR worker, WASM and Arabic/English models prepared. No external API.",
);
