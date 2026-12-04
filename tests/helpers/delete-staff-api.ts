import assert from "node:assert/strict";
async function run() {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://staff-api-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-only",
  });
  const actor = "30000000-0000-4000-8000-000000000001",
    target = "30000000-0000-4000-8000-000000000002";
  let role = "staff",
    active = true,
    rpcCalls = 0,
    errorCode = "";
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://staff-api-test.supabase.co");
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/auth/v1/user")
      return json({ id: actor, email: "owner@example.test" });
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({
        id: actor,
        role,
        active,
        permissions: { workAdmin: true },
      });
    if (url.pathname.endsWith("/rpc/delete_staff")) {
      rpcCalls++;
      assert.deepEqual(JSON.parse(String(init?.body)), { target_id: target });
      return errorCode
        ? json(
            {
              code: errorCode,
              message:
                errorCode === "P0001"
                  ? "لا يمكن حذف أدمن"
                  : "private internal detail",
            },
            400,
          )
        : json({ ok: true });
    }
    // In particular, no Auth deleteUser request or business-table DELETE is allowed.
    throw new Error(`Unexpected mock endpoint: ${url.pathname}`);
  };
  const { POST } = await import("../../src/app/api/data/route");
  const request = (id: unknown = target, auth = true) =>
    POST(
      new Request("https://app.test/api/data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(auth ? { Authorization: "Bearer test-token" } : {}),
        },
        body: JSON.stringify({ action: "deleteStaff", payload: { id } }),
      }),
    );
  assert.equal((await request(target, false)).status, 401);
  assert.equal((await request()).status, 403);
  assert.equal(rpcCalls, 0);
  role = "admin";
  active = false;
  assert.equal((await request()).status, 403);
  active = true;
  assert.equal((await request(actor)).status, 403);
  assert.equal((await request("bad-id")).status, 400);
  assert.equal((await request(null)).status, 400);
  assert.equal(rpcCalls, 0);
  const success = await request();
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), { ok: true });
  assert.equal(success.headers.get("Cache-Control"), "no-store");
  errorCode = "PGRST202";
  const missing = await request();
  assert.equal(missing.status, 503);
  assert.doesNotMatch(await missing.text(), /private internal detail/);
  errorCode = "P0001";
  const protectedAdmin = await request();
  assert.equal(protectedAdmin.status, 400);
  assert.match(await protectedAdmin.text(), /لا يمكن حذف أدمن/);
  assert.equal(rpcCalls, 3);
  console.log("Staff removal API contracts pass; no live data changed.");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
