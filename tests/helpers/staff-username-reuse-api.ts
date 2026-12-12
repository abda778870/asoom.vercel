import assert from "node:assert/strict";
async function run() {
  Object.assign(process.env, {
    NEXT_PUBLIC_SUPABASE_URL: "https://staff-reuse-test.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-only",
  });
  const actor = "30000000-0000-4000-8000-000000000001",
    oldId = "30000000-0000-4000-8000-000000000002";
  let role = "staff",
    ready = true,
    conflict = false,
    race = false;
  const authCreates: { id: string; email: string }[] = [];
  const profiles: Record<string, unknown>[] = [];
  const deletes: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, "https://staff-reuse-test.supabase.co");
    const method = init?.method || "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    if (url.pathname === "/auth/v1/user")
      return json({ id: actor, email: "owner@example.test" });
    if (url.pathname.endsWith("/rpc/my_profile"))
      return json({
        id: actor,
        role,
        active: true,
        permissions: { workAdmin: true },
      });
    if (url.pathname.endsWith("/rpc/staff_usernames_ready"))
      return ready
        ? json(true)
        : json({ code: "PGRST202", message: "missing" }, 404);
    if (url.pathname === "/rest/v1/profiles") {
      if (method === "GET") {
        assert.equal(url.searchParams.get("username"), "eq.reused_name");
        assert.equal(
          url.searchParams.get("deleted_at"),
          "is.null",
          "archived users must not reserve names or appear in live lookups",
        );
        return json(conflict ? [{ id: actor }] : []);
      }
      assert.equal(method, "POST");
      assert.notEqual(body.id, oldId);
      assert.equal(body.username, "reused_name");
      if (race)
        return json({ code: "23505", message: "duplicate username" }, 409);
      profiles.push(body);
      return json(null, 201);
    }
    if (url.pathname === "/auth/v1/admin/users") {
      assert.equal(method, "POST");
      assert.match(body.email, /^staff-[0-9a-f-]{36}@staff\.asoom\.internal$/);
      assert.notEqual(body.email, "reused_name@staff.asoom.internal");
      const identity = { id: crypto.randomUUID(), email: body.email };
      authCreates.push(identity);
      return json({ user: identity });
    }
    if (url.pathname.startsWith("/auth/v1/admin/users/") && method === "GET") {
      assert.equal(url.pathname.split("/").at(-1), authCreates.at(-1)!.id);
      return json({ user: authCreates.at(-1) });
    }
    if (
      url.pathname.startsWith("/auth/v1/admin/users/") &&
      method === "DELETE"
    ) {
      const id = url.pathname.split("/").at(-1)!;
      assert.notEqual(id, oldId, "never remove the historical Auth user");
      assert.equal(id, authCreates.at(-1)!.id);
      deletes.push(id);
      return json({});
    }
    if (url.pathname === "/rest/v1/activities") {
      assert.equal(method, "POST");
      return json(null, 201);
    }
    throw new Error(`Unexpected endpoint: ${method} ${url.pathname}`);
  };
  const { POST } = await import("../../src/app/api/data/route");
  const request = () =>
    POST(
      new Request("https://app.test/api/data", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer test-token",
        },
        body: JSON.stringify({
          action: "staff",
          payload: {
            name: "موظفة جديدة",
            username: "Reused_Name",
            password: "new-private-password-123",
            permissions: {
              add: true,
              payment: false,
              delete: false,
              profit: false,
            },
          },
        }),
      }),
    );
  assert.equal((await request()).status, 403);
  assert.equal(authCreates.length, 0);
  role = "admin";
  ready = false;
  const missing = await request();
  assert.equal(missing.status, 503);
  assert.match(await missing.text(), /011/);
  assert.equal(authCreates.length, 0);
  ready = true;
  conflict = true;
  const taken = await request();
  assert.equal(taken.status, 400);
  assert.match(await taken.text(), /اسم المستخدم موجود/);
  assert.equal(authCreates.length, 0);
  conflict = false;
  assert.equal((await request()).status, 200);
  assert.equal((await request()).status, 200);
  assert.equal(authCreates.length, 2);
  assert.notEqual(authCreates[0].email, authCreates[1].email);
  assert.notEqual(profiles[0].id, profiles[1].id);
  assert.equal(deletes.length, 0);
  race = true;
  const raced = await request();
  assert.equal(raced.status, 400, await raced.text());
  assert.equal(authCreates.length, 3);
  assert.equal(profiles.length, 2);
  assert.deepEqual(deletes, [authCreates[2].id]);
  console.log(
    "Staff username reuse API contracts pass; no live accounts changed.",
  );
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
