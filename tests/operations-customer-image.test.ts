// Fake Telegram transport only; no bot token/session or network call used.
import test from "node:test";
import assert from "node:assert/strict";
import { confirmedCustomerImage } from "../src/lib/operations/customer-image";
import type { OperationsDatabase } from "../src/lib/operations/database";
const connection = { token: "123456:" + "x".repeat(24), chatId: "-123456" };
function database(rows: unknown[]) {
  return { query: async () => ({ rows }) } as unknown as OperationsDatabase;
}
const media = {
  file_id: "synthetic_file",
  bot_id: "123456",
  mime_type: "image/jpeg",
};
test("customer images require a confirmed current-bot archive image, keep response private and bound Telegram output", async () => {
  let calls = 0;
  let filePath = "documents/product.jpg";
  const transport = (async (url: string | URL | Request) => {
    calls++;
    return String(url).endsWith("/getFile")
      ? Response.json({
          ok: true,
          result: { file_path: filePath, file_size: 4 },
        })
      : new Response(new Uint8Array([255, 216, 255, 217]), {
          headers: { "content-length": "4" },
        });
  }) as typeof fetch;
  for (const rows of [
    [],
    [{ ...media, bot_id: "other" }],
    [{ ...media, mime_type: "text/html" }],
  ])
    await assert.rejects(
      () =>
        confirmedCustomerImage(
          database(rows),
          "opaque-own-image",
          connection,
          transport,
        ),
      /ARCHIVE_REFERENCE_UNCONFIRMED/,
    );
  assert.equal(calls, 0);
  const image = await confirmedCustomerImage(
    database([media]),
    "opaque-own-image",
    connection,
    transport,
  );
  assert.equal(image.headers.get("cache-control"), "no-store, private");
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.equal((await image.arrayBuffer()).byteLength, 4);
  assert.equal(calls, 2);
  filePath = "../escape.jpg";
  await assert.rejects(
    () =>
      confirmedCustomerImage(
        database([media]),
        "opaque-own-image",
        connection,
        transport,
      ),
    /INVALID_MEDIA/,
  );
  assert.equal(calls, 3, "invalid Telegram path must never be downloaded");
  const oversized = (async (url: string | URL | Request) =>
    String(url).endsWith("/getFile")
      ? Response.json({ ok: true, result: { file_path: "documents/safe.jpg" } })
      : new Response(new Uint8Array(2097153))) as typeof fetch;
  await assert.rejects(
    () =>
      confirmedCustomerImage(
        database([media]),
        "opaque-own-image",
        connection,
        oversized,
      ),
    /MEDIA_TOO_LARGE/,
  );
});

test("proof archive writes no reference before Telegram confirmation and exact retry reuses the original bytes", async () => {
  const { archiveProofBytes } =
    await import("../src/lib/operations/proof-media");
  const rows = new Map<string, unknown[]>();
  let calls = 0;
  const tx = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith("select"))
        return { rows: rows.has(String(params[0])) ? [{}] : [] };
      assert.ok(sql.includes("'sent'"));
      rows.set(String(params[0]), params);
      return { rows: [] };
    },
  } as unknown as import("../src/lib/operations/database").OperationsQuery;
  const bytes = Buffer.from([255, 216, 255, 217]);
  const refused = (async () => {
    calls++;
    return Response.json({ ok: false });
  }) as typeof fetch;
  await assert.rejects(() =>
    archiveProofBytes(
      tx,
      connection,
      "private-display.jpg",
      bytes,
      "image/jpeg",
      refused,
    ),
  );
  assert.equal(rows.size, 0, "no invented archive reference on a failed send");
  const accepted = (async (_url: unknown, init: RequestInit) => {
    calls++;
    const form = init.body as FormData;
    const blob = form.get("document") as File;
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), bytes);
    return Response.json({
      ok: true,
      result: {
        message_id: 123,
        document: {
          file_id: "synthetic_file_id",
          file_unique_id: "synthetic_unique",
          file_size: 4,
        },
      },
    });
  }) as typeof fetch;
  await archiveProofBytes(
    tx,
    connection,
    "private-display.jpg",
    bytes,
    "image/jpeg",
    accepted,
  );
  assert.equal(rows.size, 1);
  const sent = calls;
  await archiveProofBytes(
    tx,
    connection,
    "private-display.jpg",
    bytes,
    "image/jpeg",
    accepted,
  );
  assert.equal(calls, sent, "confirmed retry must not resend bytes");
});
