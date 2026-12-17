import assert from "node:assert/strict";
async function run() {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://recycle-api-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-service",
  });
  let restricted = false;
  let role = "staff",
    permissions: Record<string, boolean> = {},
    ready = true,
    writes = 0,
    active = true;
  const id = "30000000-0000-4000-8000-000000000002";
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://recycle-api-test.supabase.co");
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/auth/v1/user")
      return json({ id, email: "test@example.test" });
    if (url.pathname.endsWith("/rpc/desk_session"))
      return json({
        id,
        active: true,
        taskOnly: true,
        role: "staff",
        permissions: {},
      });
    if (url.pathname.endsWith("/rpc/desk_command")) {
      assert.equal(JSON.parse(String(init?.body)).op, "list");
      return json({ grants: [], tasks: [] });
    }
    if (restricted && url.pathname.endsWith("/rpc/my_profile"))
      return json({ code: "P0080", message: "TASK_ACCOUNT" }, 400);
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({ id, role, permissions, active });
    if (url.pathname.endsWith("/rpc/recycle_bin_ready"))
      return ready
        ? json(true)
        : json({ code: "PGRST202", message: "missing migration" }, 404);
    if (url.pathname.endsWith("/rpc/staff_roles")) {
      assert.equal(role, "admin");
      return json([]);
    }
    if (url.pathname.endsWith("/rpc/financial_command")) {
      assert.equal(JSON.parse(String(init?.body)).action, "payment");
      writes++;
      return json({ ok: true });
    }
    if (url.pathname.endsWith("/rpc/business_command")) {
      writes++;
      const body = JSON.parse(String(init?.body));
      assert.ok(
        ["trash", "restore", "purge", "deleteOrder"].includes(body.action),
      );
      return json({ ok: true });
    }
    if (url.pathname.endsWith("/media_gc")) return json([]);
    throw new Error(`Unexpected endpoint ${url.pathname}`);
  };
  const { POST } = await import("../../src/app/api/data/route");
  const request = (
    action: string,
    kind = "order",
    confirmation = "",
    extra: Record<string, unknown> = {},
  ) =>
    POST(
      new Request("https://app.test/api/data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test",
        },
        body: JSON.stringify({
          action,
          payload: { id, kind, confirmation, ...extra },
        }),
      }),
    );
  const pay = (amount: number) =>
    request("payment", "order", "", { requestId: id, amount });
  assert.equal((await pay(1)).status, 403);
  assert.equal(
    (await request("roles", "order", "", { operation: "list" })).status,
    403,
  );
  permissions = { payment: true };
  assert.equal((await pay(0.001)).status, 400);
  assert.equal((await request("payment")).status, 400);
  assert.equal(
    (await request("expense", "order", "", { amount: 1, requestId: id }))
      .status,
    403,
  );
  assert.equal((await request("trash")).status, 403);
  assert.equal(writes, 0);
  permissions = { delete: true };
  assert.equal((await request("trash", "payment")).status, 403);
  assert.equal((await request("trash", "activity")).status, 403);
  assert.equal((await request("trash", "expense")).status, 403);
  assert.equal((await request("purge", "order", "حذف نهائي")).status, 403);
  assert.equal((await request("trash", "forged")).status, 400);
  ready = false;
  assert.equal((await request("trash")).status, 503);
  assert.equal((await request("deleteOrder")).status, 503);
  assert.equal(writes, 0);
  ready = true;
  assert.equal((await request("trash")).status, 200);
  assert.equal((await request("restore")).status, 200);
  permissions = { payment: true };
  assert.equal((await pay(1.05)).status, 200);
  role = "admin";
  assert.equal(
    (await request("roles", "order", "", { operation: "list" })).status,
    200,
  );
  assert.equal((await request("purge", "order", "yes")).status, 400);
  assert.equal((await request("purge", "order", "حذف نهائي")).status, 200);
  active = false;
  assert.equal((await request("trash")).status, 403);
  assert.equal(writes, 4);
  restricted = true;
  const restrictedLoad = await request("load");
  assert.equal(restrictedLoad.status, 200);
  const desk = await restrictedLoad.json();
  assert.equal(desk.profile.taskOnly, true);
  assert.deepEqual(desk.data.orders, []);
  assert.equal((await pay(5)).status, 403);
  assert.equal(
    (await request("desk", "order", "", { op: "configure" })).status,
    403,
  );
  assert.equal(
    (await request("desk", "order", "", { op: "list" })).status,
    200,
  );
  assert.equal(writes, 4);
  console.log("Recycle API contracts pass");
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
