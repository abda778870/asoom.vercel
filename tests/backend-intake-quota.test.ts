import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { operationsDb, readState, hash } from "../src/lib/operations/store";
import { intakeSchema } from "../src/lib/operations/intake";
import { operationsHttp } from "../src/lib/operations/http";
const directory = mkdtempSync(join(tmpdir(), "asoom-backend-quota-"));
process.env.ASOOM_INTEGRATION_PREVIEW = "1";
process.env.ASOOM_OPERATIONS_LOCAL_PATH = directory;
after(async () => {
  await (await operationsDb()).close();
  rmSync(directory, { recursive: true, force: true });
});

test("temporary media reservations are durable, bounded by bytes/count, retry-safe and released only by completed cleanup", async () => {
  const db = await intakeSchema();
  const customerId = (await readState()).data.customers[0].id;
  const requestId = randomUUID(),
    token = randomUUID(),
    csrf = randomUUID();
  await db.query("insert into intake_requests(id,customer_id) values($1,$2)", [
    requestId,
    customerId,
  ]);
  await db.query("insert into intake_sessions values($1,$2,$3,$4)", [
    hash(token),
    csrf,
    requestId,
    Date.now() + 60000,
  ]);
  async function init(id: string, size: number) {
    const r = await operationsHttp(
      new Request(
        "http://quota.invalid/api/operations/intake/customer/upload/init",
        {
          method: "POST",
          headers: {
            Origin: "http://quota.invalid",
            Cookie: "asoom_intake=" + token,
            "X-ASOOM-CSRF": csrf,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ id, size, sha256: "a".repeat(64) }),
        },
      ),
      ["intake", "customer", "upload", "init"],
    );
    return {
      status: r.status,
      body: await r.json(),
      retry: r.headers.get("retry-after"),
    };
  }
  const ids = Array.from({ length: 20 }, () => randomUUID());
  for (const id of ids) assert.equal((await init(id, 4)).status, 200);
  const blocked = await init(randomUUID(), 4);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error, "INTAKE_MEDIA_QUOTA");
  assert.equal(blocked.retry, "60");
  assert.equal(
    (await init(ids[0], 4)).status,
    200,
    "retry of reserved upload needs no extra capacity",
  );
  assert.equal(
    (
      await db.query<{ n: number }>(
        "select count(*)::int n from intake_uploads where request_id=$1",
        [requestId],
      )
    ).rows[0].n,
    20,
  );
  // Synthetic confirmation-cleanup state. No live archive or deletion is being claimed.
  await db.query(
    "update intake_uploads set ready=true,original=null,thumbnail=null where request_id=$1",
    [requestId],
  );
  const large = Array.from({ length: 5 }, () => randomUUID());
  for (const id of large)
    assert.equal((await init(id, 20 * 1024 * 1024)).status, 200);
  assert.equal(
    (await init(randomUUID(), 4)).status,
    429,
    "100MiB reservation cap applies even before chunks arrive",
  );
  // Ready alone does not free temporary bytes: partial archiving still owns capacity.
  await db.query(
    "update intake_uploads set ready=true,original=$1 where request_id=$2 and id=$3",
    [new Uint8Array([1, 2, 3, 4]), requestId, large[0]],
  );
  assert.equal((await init(randomUUID(), 4)).status, 429);
  await db.query(
    "update intake_uploads set original=null,thumbnail=null where request_id=$1 and id=$2",
    [requestId, large[0]],
  );
  assert.equal((await init(randomUUID(), 4)).status, 200);
});
