/** Actual encryption/decryption and CLI restore drill against the local preview only. */
import assert from "node:assert/strict";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
const base = new URL(process.env.ASOOM_DRILL_URL || "http://127.0.0.1:4100");
if (
  base.protocol !== "http:" ||
  !["127.0.0.1", "localhost"].includes(base.hostname) ||
  base.pathname !== "/" ||
  base.search ||
  base.username ||
  base.password ||
  process.env.VERCEL ||
  process.env.VERCEL_ENV === "production"
)
  throw Error("LOCAL_PREVIEW_ONLY");
const login = await fetch(new URL("/api/operations/login", base), {
  method: "POST",
  redirect: "error",
  headers: { Origin: base.origin, "Content-Type": "application/json" },
  body: JSON.stringify({
    username: "preview",
    password: process.env.ASOOM_PREVIEW_PASSWORD || "asoom-preview-2026",
  }),
});
assert.equal(login.status, 200);
const { csrf } = await login.json();
const snapshot = await fetch(new URL("/api/operations/recovery/export", base), {
  method: "POST",
  redirect: "error",
  headers: {
    Origin: base.origin,
    Cookie: login.headers.get("set-cookie")!.split(";")[0],
    "X-ASOOM-CSRF": csrf,
  },
});
assert.equal(snapshot.status, 200);
const bytes = Buffer.from(await snapshot.text());
const id = `system-drill-${Date.now()}-${randomBytes(4).toString("hex")}`;
const scratch = resolve(".cache/system-completion", id);
await mkdir(scratch, { recursive: true, mode: 0o700 });
const input = resolve(scratch, "restore-input.json"),
  output = resolve("backups", `restored-${id}`);
// Ephemeral drill key: never stored or logged. This artifact is not a retained production backup.
const key = randomBytes(32),
  iv = randomBytes(12),
  cipher = createCipheriv("aes-256-gcm", key, iv);
const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]),
  tag = cipher.getAuthTag();
const decrypt = (data: Buffer) => {
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
};
let db: PGlite | undefined;
try {
  const envelope = {
    format: "asoom-isolated-drill-aes256gcm-1",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
  await writeFile(
    resolve(scratch, "snapshot.encrypted.json"),
    JSON.stringify(envelope),
    { mode: 0o600 },
  );
  const corrupt = Buffer.from(ciphertext);
  corrupt[0] ^= 1;
  assert.throws(() => decrypt(corrupt), /auth|authenticate/i);
  const plain = decrypt(ciphertext);
  assert.deepEqual(plain, bytes);
  await writeFile(input, plain, { mode: 0o600 });
  plain.fill(0);
  execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/restore-isolated-workspace.mjs",
      "--input",
      input,
      "--output",
      output,
    ],
    {
      env: {
        ...process.env,
        ASOOM_INTEGRATION_PREVIEW: "1",
        ASOOM_OPERATIONS_PRODUCTION: "0",
        VERCEL: "",
        VERCEL_ENV: "development",
      },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 90000,
    },
  );
  db = new PGlite(output);
  const backup = JSON.parse(bytes.toString("utf8")),
    payload = JSON.parse(backup.payload);
  const sections = [];
  for (const section of payload.sections) {
    assert.match(section.name, /^[a-z_]+$/);
    const count = Number(
      (
        await db.query<{ count: string }>(
          `select count(*) as count from ${section.name}`,
        )
      ).rows[0].count,
    );
    const expected = section.rows.length;
    // Restorer explicitly ensures a disabled notification config row for older snapshots.
    assert.equal(
      count,
      expected +
        (section.name === "smart_notification_state" &&
        !section.rows.some((r: { id: string }) => r.id === "__config")
          ? 1
          : 0),
    );
    sections.push({ table: section.name, expected, restored: count });
  }
  const state = (
    await db.query<{
      body: { data: unknown; customerLinks: unknown[]; grants: unknown[] };
    }>("select body from workspace")
  ).rows[0].body;
  const original = payload.sections.find(
    (s: { name: string }) => s.name === "workspace",
  ).rows[0].body;
  assert.deepEqual(state.data, original.data);
  assert.deepEqual(state.customerLinks, []);
  assert.deepEqual(state.grants, []);
  assert.equal(
    Number(
      (
        await db.query<{ count: string }>(
          "select count(*) as count from sessions",
        )
      ).rows[0].count,
    ),
    0,
  );
  assert.equal(
    Number(
      (
        await db.query<{ count: string }>(
          "select count(*) as count from operation_jobs where enabled=true",
        )
      ).rows[0].count,
    ),
    0,
  );
  const report = {
    scope:
      "Isolated test-data snapshot only; NOT a production backup or production restore proof",
    encryption:
      "AES-256-GCM, random ephemeral in-memory 256-bit key; key destroyed after drill",
    ciphertextSha256: createHash("sha256").update(ciphertext).digest("hex"),
    corruptedCiphertextRejected: true,
    cliRestorePassed: true,
    businessDataEqual: true,
    sessionsExcluded: true,
    grantsRevoked: true,
    jobsDisabled: true,
    sections,
  };
  await writeFile(
    resolve(".cache/system-completion/restore-result.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await db?.close();
  key.fill(0);
  bytes.fill(0);
  await rm(input, { force: true });
}
