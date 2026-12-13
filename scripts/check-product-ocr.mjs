// Real OCR smoke test. Input must be a real image; no fabricated recognition output.
import { createWorker } from "tesseract.js";
import { resolve } from "node:path";
import { writeFile } from "node:fs/promises";
const input = process.argv[2];
if (!input) throw Error("Provide image path");
const worker = await createWorker(["eng", "ara"], 1, {
  langPath: resolve("public/ocr-assets"),
  cachePath: resolve(".cache"),
  logger: (m) => {
    if (m.status === "recognizing text")
      console.log(Math.round(m.progress * 100) + "%");
  },
});
try {
  const { data } = await worker.recognize(input);
  await writeFile(
    ".cache/real-product-ocr.json",
    JSON.stringify(
      { input, confidence: data.confidence, text: data.text },
      null,
      2,
    ),
  );
  console.log(JSON.stringify({ confidence: data.confidence, text: data.text }));
} finally {
  await worker.terminate();
}
