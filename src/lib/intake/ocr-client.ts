"use client";
import type { Worker } from "tesseract.js";
import { parseProductText } from "./product";
/** All image recognition remains on-device, with same-origin worker, WASM and models. */
export async function createProductReader(
  progress: (fraction: number) => void,
  signal?: AbortSignal,
) {
  const { createWorker } = await import("tesseract.js");
  let worker: Worker | undefined;
  const abortError = () => new DOMException("Reading cancelled", "AbortError");
  const creating = createWorker(["eng", "ara"], 1, {
    workerPath: "/ocr-assets/worker.min.js",
    corePath: "/ocr-assets",
    langPath: "/ocr-assets",
    workerBlobURL: false,
    logger: (m) => {
      if (m.status === "recognizing text") progress(m.progress);
    },
  });
  // An abandoned initialization may resolve later: terminate it instead of leaking a worker.
  creating
    .then((value) => {
      if (signal?.aborted) void value.terminate();
    })
    .catch(() => {});
  const cancellable = <T>(work: Promise<T>, timeout: number) =>
    new Promise<T>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown, value?: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve(value!);
      };
      const cancel = () => {
        void worker?.terminate();
        finish(abortError());
      };
      const timer = setTimeout(() => {
        void worker?.terminate();
        finish(Error("OCR_TIMEOUT"));
      }, timeout);
      signal?.addEventListener("abort", cancel, { once: true });
      if (signal?.aborted) cancel();
      work.then((value) => finish(undefined, value), finish);
    });
  try {
    worker = await cancellable(creating, 90000);
  } catch (e) {
    creating.then((w) => w.terminate()).catch(() => {});
    throw e;
  }
  const active = worker;
  return {
    async read(file: File) {
      const result = await cancellable(active.recognize(file), 120000);
      return parseProductText(result.data.text, result.data.confidence);
    },
    close: () => active.terminate(),
  };
}
