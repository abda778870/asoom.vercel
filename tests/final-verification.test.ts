import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { operationsHttp } from "../src/lib/operations/http";
import { operationsDb, readState } from "../src/lib/operations/store";
import { exportWorkspace } from "../src/lib/operations/recovery";
import { PGlite } from "@electric-sql/pglite";
const directory = mkdtempSync(join(tmpdir(), "asoom-final-verification-"));
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = join(directory, "source-db");
after(async () => {
  process.env.ASOOM_INTEGRATION_PREVIEW = "1";
  await (await operationsDb()).close();
  rmSync(directory, { recursive: true, force: true });
});
async function request(
  path: string,
  method = "GET",
  value?: unknown,
  cookie = "",
  csrf = "",
) {
  return operationsHttp(
    new Request("http://final.invalid/api/operations/" + path, {
      method,
      headers: {
        Origin: "http://final.invalid",
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-ASOOM-CSRF": csrf,
      },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    }),
    path.split("/"),
  );
}
test("FINAL-001 restore into absent backups root preserves permanent profiles and permissions but no bearer sessions; export never mutates source", async () => {
  const state = await readState(),
    admin = state.data.profiles[0];
  state.data.profiles.push(
    {
      id: "10000000-0000-4000-8000-000000000001",
      username: "fixture_work_admin",
      name: "دور محفوظ — اختبار فقط",
      role: "staff",
      active: true,
      permissions: {
        workAdmin: true,
        add: true,
        payment: true,
        delete: false,
        profit: false,
      },
    },
    {
      id: "10000000-0000-4000-8000-000000000002",
      username: "fixture_inactive",
      name: "حساب معطل محفوظ",
      role: "staff",
      active: false,
      permissions: { add: false, payment: false, delete: false, profit: false },
    },
  );
  state.customerLinks = [
    {
      tokenHash: "fixture-hash-not-a-bearer",
      orderId: "fixture-unused",
      used: false,
      expiresAt: Date.now() + 60000,
    },
  ];
  await (
    await operationsDb()
  ).query("update workspace set body=$1 where id=1", [JSON.stringify(state)]);
  const logged = await request("login", "POST", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  assert.equal(logged.status, 200);
  const cookie = logged.headers.get("set-cookie")!.split(";")[0],
    { csrf } = await logged.json();
  assert.equal(
    (await request("workspace", "GET", undefined, cookie)).status,
    200,
  );
  const backup = await exportWorkspace(admin),
    payload = JSON.parse(backup.payload),
    workspace = payload.sections.find(
      (s: { name: string }) => s.name === "workspace",
    ).rows[0].body;
  assert.deepEqual(workspace.data.profiles, state.data.profiles);
  assert.deepEqual(workspace.customerLinks, []);
  assert.deepEqual(workspace.grants, []);
  assert.equal((await readState()).customerLinks!.length, 1);
  assert.equal(
    (await request("workspace", "GET", undefined, cookie)).status,
    200,
    "export does not log out source users",
  );
  const fresh = join(directory, "fresh-restore-root");
  const { mkdirSync } = await import("node:fs");
  mkdirSync(fresh);
  const input = join(directory, "backup.json");
  writeFileSync(input, JSON.stringify(backup));
  const args = [
    "--import",
    pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href,
    resolve("scripts/restore-isolated-workspace.mjs"),
    "--input",
    input,
    "--output",
    "backups/restored-clean",
  ];
  const output = execFileSync(process.execPath, args, {
    cwd: fresh,
    encoding: "utf8",
  });
  assert.match(output, /RESTORE_VERIFIED/);
  const restored = new PGlite(join(fresh, "backups/restored-clean"));
  try {
    const stored = await restored.query<{ body: typeof state }>(
      "select body from workspace where id=1",
    );
    assert.deepEqual(stored.rows[0].body.data.profiles, state.data.profiles);
    for (const table of [
      "sessions",
      "customer_sessions",
      "intake_sessions",
      "intake_invites",
    ])
      assert.equal(
        (
          await restored.query<{ n: number }>(
            "select count(*)::int as n from " + table,
          )
        ).rows[0].n,
        0,
      );
    const originalAuthSchema = await restored.query<{ n: number }>(
      "select count(*)::int n from information_schema.tables where table_schema='auth' and table_name='users'",
    );
    assert.equal(
      originalAuthSchema.rows[0].n,
      0,
      "isolated backup is not a Supabase Auth backup",
    );
  } finally {
    await restored.close();
  }
  assert.throws(
    () => execFileSync(process.execPath, args, { cwd: fresh, stdio: "pipe" }),
    /Command failed/,
  );
  assert.equal((await request("logout", "POST", {}, cookie, csrf)).status, 200);
  assert.equal(
    (await request("workspace", "GET", undefined, cookie)).status,
    401,
  );
  const again = await request("login", "POST", {
    username: "preview",
    password: "asoom-preview-2026",
  });
  assert.equal(again.status, 200);
  assert.equal((await readState()).data.profiles[0].id, admin.id);
  const viewer = await request("login", "POST", {
      username: "viewer",
      password: "asoom-preview-2026",
    }),
    viewerCookie = viewer.headers.get("set-cookie")!.split(";")[0];
  assert.equal(
    (await request("recovery/download", "GET", undefined, viewerCookie)).status,
    403,
  );
  assert.equal((await request("recovery/download")).status, 401);
  // Verify the authorized byte stream too, without depending on the delivery archive.
  const originalCwd = process.cwd();
  const fixtureRoot = join(directory, "download-fixture");
  const fixtureArchive = join(fixtureRoot, "recovery/final-verification-001");
  mkdirSync(fixtureArchive, { recursive: true });
  const bytes = Buffer.from([80, 75, 3, 4, 0, 255, 11, 22]);
  writeFileSync(
    join(fixtureArchive, "ASOOM-FINAL-VERIFICATION-001-restore.zip"),
    bytes,
  );
  try {
    process.chdir(fixtureRoot);
    const download = await request(
      "recovery/download",
      "GET",
      undefined,
      again.headers.get("set-cookie")!.split(";")[0],
    );
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-type"), "application/zip");
    assert.equal(download.headers.get("cache-control"), "no-store, private");
    assert.equal(download.headers.get("content-length"), String(bytes.length));
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
  } finally {
    process.chdir(originalCwd);
  }
});
test("FINAL-001 preview endpoints are opt-in only and fail closed under Vercel/production", async () => {
  process.env.ASOOM_INTEGRATION_PREVIEW = "0";
  assert.equal(
    (
      await request("login", "POST", {
        username: "preview",
        password: "asoom-preview-2026",
      })
    ).status,
    404,
  );
  process.env.ASOOM_INTEGRATION_PREVIEW = "1";
  const old = process.env.VERCEL;
  try {
    process.env.VERCEL = "1";
    assert.equal((await request("workspace")).status, 404);
  } finally {
    if (old === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = old;
  }
  const env = process.env.VERCEL_ENV;
  try {
    process.env.VERCEL_ENV = "production";
    assert.equal(
      (
        await request("login", "POST", {
          username: "preview",
          password: "asoom-preview-2026",
        })
      ).status,
      404,
    );
  } finally {
    if (env === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = env;
  }
});
