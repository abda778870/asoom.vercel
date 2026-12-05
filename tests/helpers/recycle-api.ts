import assert from "node:assert/strict";
async function run() {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://recycle-api-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-service",
  });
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
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({ id, role, permissions, active });
    if (url.pathname.endsWith("/rpc/recycle_bin_ready"))
      return ready
        ? json(true)
        : json({ code: "PGRST202", message: "missing migration" }, 404);
    if (url.pathname.endsWith("/rpc/app_command")) {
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
  const request = (action: string, kind = "order", confirmation = "") =>
    POST(
      new Request("https://app.test/api/data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test",
        },
        body: JSON.stringify({ action, payload: { id, kind, confirmation } }),
      }),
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
  role = "admin";
  assert.equal((await request("purge", "order", "yes")).status, 400);
  assert.equal((await request("purge", "order", "حذف نهائي")).status, 200);
  active = false;
  assert.equal((await request("trash")).status, 403);
  assert.equal(writes, 3);
  console.log("Recycle API contracts pass");
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
