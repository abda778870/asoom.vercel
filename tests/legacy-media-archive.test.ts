// Synthetic transports and metadata only. These tests do not claim a live Telegram test.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  archiveLegacyMedia,
  flushLegacyGarbage,
} from "../src/lib/legacy-media-archive";
import { verifyTelegramDocument } from "../src/lib/telegram-file-verification";

const connection = {
  token: "123456:synthetic_test_token_not_real",
  chatId: "-100000001",
};
const bytes = new Uint8Array([255, 216, 255, 217]);
function fixture(
  options: {
    sent?: boolean;
    wrongBot?: boolean;
    missing?: boolean;
    referenced?: unknown;
    metadataError?: boolean;
    removeError?: boolean;
    lookupError?: boolean;
  } = {},
) {
  const events: string[] = [];
  let archive = {
    status: options.sent ? "sent" : "pending",
    attempts: 0,
    file_id: options.sent ? "existing_file_id" : null,
    bot_id: options.wrongBot ? "999999" : "123456",
  };
  const admin = {
    from(table: string) {
      let changes: Record<string, unknown> | undefined;
      let deleting = false;
      const result = () => {
        if (changes) {
          events.push(`metadata:${Object.keys(changes).join(",")}`);
          if (changes.status && options.metadataError) return { error: {} };
          archive = { ...archive, ...changes };
          return { error: null };
        }
        if (deleting) {
          events.push(`delete:${table}`);
          return { error: null };
        }
        return {
          data:
            table === "media_gc"
              ? [{ path: "legacy/image.jpg" }]
              : { ...archive },
          error: options.lookupError ? {} : null,
        };
      };
      const q = {
        select() {
          return q;
        },
        update(v: Record<string, unknown>) {
          changes = v;
          return q;
        },
        delete() {
          deleting = true;
          return q;
        },
        eq() {
          return q;
        },
        limit: async () => result(),
        single: async () => result(),
        maybeSingle: async () => result(),
        then(resolve: (value: unknown) => void) {
          resolve(result());
        },
      };
      return q;
    },
    storage: {
      from(bucket: string) {
        assert.equal(bucket, "sales-media");
        return {
          download: async () => {
            events.push("source");
            return {
              data: options.missing
                ? null
                : new Blob([bytes], { type: "image/jpeg" }),
              error: null,
            };
          },
          remove: async (paths: string[]) => {
            events.push("remove");
            assert.deepEqual(paths, ["legacy/image.jpg"]);
            return { error: options.removeError ? {} : null };
          },
        };
      },
    },
    rpc: async (name: string) => {
      assert.equal(name, "media_path_in_use");
      return { data: options.referenced ?? false, error: null };
    },
  } as unknown as SupabaseClient;
  const transport = (mode = "ok") =>
    (async (url: unknown, init: RequestInit) => {
      const address = String(url);
      if (address.endsWith("/sendDocument")) {
        events.push("send");
        assert.deepEqual(
          new Uint8Array(
            await (
              (init.body as FormData).get("document") as Blob
            ).arrayBuffer(),
          ),
          bytes,
        );
        return Response.json({
          ok: true,
          result: {
            message_id: 1,
            document: {
              file_id: "new_file_id",
              file_unique_id: "unique",
              file_size: bytes.length,
            },
          },
        });
      }
      if (address.endsWith("/getFile")) {
        events.push("getFile");
        if (mode === "getFile-fails") return Response.json({ ok: false });
        return Response.json({
          ok: true,
          result: {
            file_path: mode === "unsafe" ? "../private" : "documents/file.jpg",
            file_size: mode === "size" ? 9 : bytes.length,
          },
        });
      }
      events.push("readback");
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      if (mode === "throw") throw Error(`transport ${connection.token}`);
      if (mode === "http") return new Response("unavailable", { status: 503 });
      return new Response(
        mode === "mismatch"
          ? new Uint8Array([0, 0, 0, 0])
          : mode === "oversize"
            ? new Uint8Array(5)
            : mode === "short"
              ? new Uint8Array(2)
              : bytes,
      );
    }) as typeof fetch;
  return { admin, events, transport, archive: () => archive };
}

test("legacy archive commits reference then verifies exact read-back before purging only the Storage duplicate", async () => {
  const f = fixture();
  assert.equal(
    await archiveLegacyMedia(
      f.admin,
      connection,
      "legacy/image.jpg",
      "synthetic",
      f.transport(),
    ),
    true,
  );
  assert.ok(
    f.events.indexOf("send") <
      f.events.findIndex((e) => e.startsWith("metadata:status")),
  );
  assert.ok(
    f.events.findIndex((e) => e.startsWith("metadata:status")) <
      f.events.indexOf("readback"),
  );
  assert.ok(f.events.indexOf("readback") < f.events.indexOf("remove"));
  assert.equal(f.archive().status, "sent");
  assert.equal(f.archive().file_id, "new_file_id");
  assert.ok(!f.events.some((e) => e.startsWith("delete:")));
});

for (const mode of [
  "getFile-fails",
  "unsafe",
  "size",
  "mismatch",
  "oversize",
  "short",
  "http",
  "throw",
]) {
  test(`legacy ${mode} failure retains bytes, metadata and GC queue; a retry reuses the saved reference`, async () => {
    const f = fixture();
    assert.equal(
      await archiveLegacyMedia(
        f.admin,
        connection,
        "legacy/image.jpg",
        "synthetic",
        f.transport(mode),
      ),
      false,
    );
    assert.ok(!f.events.includes("remove"));
    assert.equal(f.archive().status, "sent");
    assert.equal(f.archive().file_id, "new_file_id");
    f.events.length = 0;
    assert.equal(
      await archiveLegacyMedia(
        f.admin,
        connection,
        "legacy/image.jpg",
        "synthetic",
        f.transport(),
      ),
      true,
    );
    assert.ok(!f.events.includes("send"));
    assert.ok(f.events.indexOf("readback") < f.events.indexOf("remove"));
    const gc = fixture({ sent: true });
    assert.equal(
      await flushLegacyGarbage(gc.admin, connection, gc.transport(mode)),
      0,
    );
    assert.ok(!gc.events.includes("remove"));
    assert.ok(!gc.events.includes("delete:media_gc"));
  });
}

test("legacy GC needs archive, matching original bot, readable local bytes and no live OR trashed references", async () => {
  for (const options of [
    {},
    { sent: true, wrongBot: true },
    { sent: true, missing: true },
    { sent: true, referenced: true },
    { sent: true, referenced: "false" },
    { sent: true, lookupError: true },
  ]) {
    const f = fixture(options);
    assert.equal(
      await flushLegacyGarbage(f.admin, connection, f.transport()),
      0,
    );
    assert.ok(!f.events.includes("remove"));
    assert.ok(!f.events.includes("delete:media_gc"));
  }
  const f = fixture({ sent: true });
  assert.equal(await flushLegacyGarbage(f.admin, connection, f.transport()), 1);
  assert.ok(f.events.indexOf("readback") < f.events.indexOf("remove"));
  assert.ok(f.events.indexOf("remove") < f.events.indexOf("delete:media_gc"));
  assert.ok(!f.events.includes("delete:media_archive"));
  assert.ok(!f.events.includes("send"));
});

test("legacy archive cannot purge when recording the confirmed reference or removing Storage fails", async () => {
  const mark = fixture({ metadataError: true });
  assert.equal(
    await archiveLegacyMedia(
      mark.admin,
      connection,
      "legacy/image.jpg",
      "synthetic",
      mark.transport(),
    ),
    false,
  );
  assert.ok(!mark.events.includes("remove"));
  const remove = fixture({ sent: true, removeError: true });
  assert.equal(
    await flushLegacyGarbage(remove.admin, connection, remove.transport()),
    0,
  );
  assert.ok(!remove.events.includes("delete:media_gc"));
});

test("verification errors are bounded and never leak bot URLs or tokens", async () => {
  const f = fixture();
  await assert.rejects(
    () =>
      verifyTelegramDocument(
        connection,
        "existing_file_id",
        bytes,
        f.transport("throw"),
      ),
    (error) => {
      assert.equal((error as Error).message, "ARCHIVE_READBACK_UNCONFIRMED");
      assert.ok(!(error as Error).message.includes(connection.token));
      return true;
    },
  );
  await assert.rejects(
    () =>
      verifyTelegramDocument(
        connection,
        "existing_file_id",
        new Uint8Array(),
        f.transport(),
      ),
    /ARCHIVE_READBACK_UNCONFIRMED/,
  );
});

test("proof read-back uses committed references with original-bot binding and exact byte comparison", async () => {
  const { verifyArchivedBytes } =
    await import("../src/lib/telegram-file-verification");
  const paths: string[] = [];
  const f = fixture({ sent: true });
  const db = {
    async query<R>(_sql: string, params?: unknown[]) {
      paths.push(String(params?.[0]));
      return {
        rows: [{ file_id: "existing_file_id", bot_id: "123456" }] as R[],
      };
    },
  };
  await verifyArchivedBytes(
    db,
    connection,
    "proof-original",
    bytes,
    f.transport(),
  );
  await verifyArchivedBytes(
    db,
    connection,
    "proof-display",
    bytes,
    f.transport(),
  );
  assert.deepEqual(paths, ["proof-original", "proof-display"]);
  assert.ok(!f.events.includes("send"));
  await assert.rejects(
    () =>
      verifyArchivedBytes(
        db,
        connection,
        "proof-original",
        bytes,
        f.transport("mismatch"),
      ),
    /ARCHIVE_READBACK_UNCONFIRMED/,
  );
  const calls = f.events.length;
  for (const rows of [
    [],
    [{ file_id: "existing_file_id", bot_id: "other_bot" }],
  ]) {
    await assert.rejects(
      () =>
        verifyArchivedBytes(
          { query: async <R>() => ({ rows: rows as R[] }) },
          connection,
          "proof-original",
          bytes,
          f.transport(),
        ),
      /ARCHIVE_READBACK_UNCONFIRMED/,
    );
  }
  assert.equal(
    f.events.length,
    calls,
    "wrong/missing original reference must not call Telegram",
  );
});
