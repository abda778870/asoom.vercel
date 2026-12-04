import assert from "node:assert/strict";
async function run() {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://whatsapp-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-server-key",
  });
  const uid = "40000000-0000-4000-8000-000000000001",
    orderId = "40000000-0000-4000-8000-000000000002";
  let permitted = false,
    limited = false,
    graphCalls = 0,
    fail = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (url.origin === "https://graph.facebook.com") {
      graphCalls++;
      if (fail) return json({ error: { message: "private-meta-token" } }, 400);
      if (url.pathname.endsWith("/media")) return json({ id: "1234" });
      const body = JSON.parse(String(init?.body));
      assert.equal(body.to, "967777123456");
      return json({ messages: [{ id: "wamid.test" }] });
    }
    assert.equal(url.origin, "https://whatsapp-test.supabase.co");
    if (url.pathname === "/auth/v1/user")
      return json({ id: uid, email: "owner@example.test" });
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({
        id: uid,
        active: true,
        role: "staff",
        permissions: { workAdmin: permitted },
      });
    if (url.pathname.endsWith("/rpc/check_rate_limit")) return json(!limited);
    if (url.pathname === "/rest/v1/orders")
      return json([{ customer_id: "customer-from-db", number: 1001 }]);
    if (url.pathname === "/rest/v1/customers") {
      assert.equal(url.searchParams.get("id"), "eq.customer-from-db");
      return json([{ phone: "777123456" }]);
    }
    throw new Error("Unexpected endpoint " + url.pathname);
  };
  const { GET, POST } =
    await import("../../src/app/api/invoices/whatsapp/route");
  const headers = { Authorization: "Bearer test-token" };
  const get = () =>
    GET(new Request("https://app.test/api/invoices/whatsapp", { headers }));
  const post = (consent = true, valid = true) => {
    const body = new FormData();
    body.set(
      "file",
      new Blob(
        [
          new Uint8Array(
            valid
              ? [137, 80, 78, 71, 13, 10, 26, 10]
              : [1, 2, 3, 4, 5, 6, 7, 8],
          ),
        ],
        { type: "image/png" },
      ),
      "invoice.png",
    );
    body.set("orderId", orderId);
    body.set("consent", String(consent));
    body.set("phone", "15555555555");
    return POST(
      new Request("https://app.test/api/invoices/whatsapp", {
        method: "POST",
        headers,
        body,
      }),
    );
  };
  assert.equal((await get()).status, 403);
  assert.equal((await post()).status, 403);
  permitted = true;
  assert.deepEqual(await (await get()).json(), { configured: false });
  assert.equal((await post()).status, 503);
  Object.assign(process.env, {
    WHATSAPP_ACCESS_TOKEN: "private-meta-token",
    WHATSAPP_PHONE_NUMBER_ID: "12345",
    WHATSAPP_GRAPH_VERSION: "v23.0",
  });
  assert.deepEqual(await (await get()).json(), { configured: true });
  assert.equal((await post(false)).status, 400);
  assert.equal((await post(true, false)).status, 400);
  assert.equal(graphCalls, 0);
  limited = true;
  assert.equal((await post()).status, 429);
  assert.equal(graphCalls, 0);
  limited = false;
  const sent = await post();
  assert.equal(sent.status, 200);
  assert.deepEqual(await sent.json(), {
    accepted: true,
    recipient: "967777123456",
  });
  assert.equal(graphCalls, 2);
  fail = true;
  const rejected = await post();
  assert.equal(rejected.status, 502);
  assert.doesNotMatch(await rejected.text(), /private-meta-token/);
  console.log("WhatsApp invoice API contracts pass");
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
