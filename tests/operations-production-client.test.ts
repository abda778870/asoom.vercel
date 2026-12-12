import test from "node:test";
import assert from "node:assert/strict";
import { createProductionOperationsPort } from "../src/lib/operations/production-client";

test("production companion uses a fresh original bearer per call and never preview cookies or upload replacement", async () => {
  const calls: { path: string; init: RequestInit }[] = [];
  let token = "synthetic-token-one";
  const port = createProductionOperationsPort(
    async () => token,
    async (path, init) => {
      calls.push({ path: String(path), init: init! });
      return Response.json(
        String(path).endsWith("execute")
          ? { confirmed: true, message: "confirmed by synthetic transport" }
          : { orderId: "fixture-order" },
      );
    },
  );
  const controller = new AbortController();
  await port.load("fixture-order", "pricing", controller.signal, {
    question: "سؤال تجريبي",
  });
  token = "synthetic-token-refreshed";
  const input = {
    orderId: "fixture-order",
    section: "pricing" as const,
    actionId: "fixture-action",
    revision: "1",
    operationId: "stable-operation-id",
    values: {},
  };
  assert.equal((await port.execute(input)).confirmed, true);
  assert.equal(calls[0].init.signal, controller.signal);
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(
    new Headers(calls[0].init.headers).get("authorization"),
    "Bearer synthetic-token-one",
  );
  assert.equal(
    new Headers(calls[1].init.headers).get("authorization"),
    "Bearer synthetic-token-refreshed",
  );
  assert.equal(
    JSON.parse(calls[1].init.body as string).operationId,
    "stable-operation-id",
  );
  assert.ok(calls.every((c) => c.path.startsWith("/api/operations/")));
});

test("production companion rejects no-session, unconfirmed, and failed responses without retries/fallback", async () => {
  let calls = 0;
  const input = {
    orderId: "fixture-order",
    section: "pricing" as const,
    actionId: "fixture-action",
    revision: "1",
    operationId: "stable-operation-id",
    values: {},
  };
  const absent = createProductionOperationsPort(
    async () => undefined,
    async () => {
      calls++;
      return Response.json({});
    },
  );
  await assert.rejects(() => absent.execute(input));
  assert.equal(calls, 0);
  for (const response of [
    Response.json({ confirmed: false }),
    Response.json({ confirmed: true }),
    Response.json({ error: "SAFETY_GATE" }, { status: 503 }),
  ]) {
    const port = createProductionOperationsPort(
      async () => "synthetic-token",
      async () => {
        calls++;
        return response;
      },
    );
    await assert.rejects(() => port.execute(input));
  }
  assert.equal(calls, 3);
});

test("production routes never accept preview sessions or expose preview workspace, recovery, uploads and staff credentials", async () => {
  const saved = { ...process.env };
  try {
    process.env.ASOOM_OPERATIONS_PRODUCTION = "1";
    process.env.VERCEL_ENV = "production";
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      "https://iehqujvrtdrcyjkzvtmz.supabase.co";
    const { operationsHttp } = await import("../src/lib/operations/http");
    for (const path of [
      "login",
      "workspace",
      "command",
      "media",
      "media/anything",
      "recovery/export",
    ]) {
      const r = await operationsHttp(
        new Request("https://asoom.invalid/api/operations/" + path, {
          headers: { cookie: "asoom_local_operations=" + "a".repeat(64) },
        }),
        path.split("/"),
      );
      assert.equal(r.status, 404);
    }
    const r = await operationsHttp(
      new Request("https://asoom.invalid/api/operations/panel", {
        headers: { cookie: "asoom_local_operations=" + "a".repeat(64) },
      }),
      ["panel"],
    );
    assert.equal(r.status, 401);
  } finally {
    for (const key of Object.keys(process.env))
      if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
