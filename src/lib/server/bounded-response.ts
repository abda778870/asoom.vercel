/** Server-only bounded transport decoding. Never buffers an unbounded supplier/bot response. */
export async function readBoundedResponse(
  response: Response,
  limit: number,
  timeoutMs = 20000,
): Promise<Buffer> {
  const declared = response.headers.get("content-length");
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > limit)
  ) {
    void response.body?.cancel().catch(() => {});
    throw Error("RESPONSE_BODY_LIMIT");
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("RESPONSE_BODY_MISSING");
  const chunks: Uint8Array[] = [];
  let size = 0;
  let complete = false;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(Error("RESPONSE_BODY_TIMEOUT"));
      void reader.cancel().catch(() => {});
    }, timeoutMs);
  });
  try {
    for (;;) {
      const part = await Promise.race([reader.read(), deadline]);
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit || chunks.length >= 16384)
        throw Error("RESPONSE_BODY_LIMIT");
      chunks.push(part.value);
    }
    complete = true;
    return Buffer.concat(chunks, size);
  } finally {
    clearTimeout(timer!);
    if (!complete) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
