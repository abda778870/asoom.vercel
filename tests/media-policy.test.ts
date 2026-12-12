import { test } from "node:test";
import assert from "node:assert/strict";
import { hasConfirmedArchive } from "../src/lib/media-policy";

test("media deletion requires a positively confirmed archive, never missing metadata or lookup failure", () => {
  assert.equal(
    hasConfirmedArchive({ status: "sent", file_id: "TEST_FILE_ID" }, null),
    true,
  );
  assert.equal(hasConfirmedArchive({ status: "pending" }, null), false);
  assert.equal(hasConfirmedArchive({ status: "failed" }, null), false);
  assert.equal(hasConfirmedArchive({ status: "sent" }, null), false);
  assert.equal(hasConfirmedArchive(null, null), false);
  assert.equal(
    hasConfirmedArchive(null, new Error("database unavailable")),
    false,
  );
  assert.equal(
    hasConfirmedArchive({ status: "sent" }, { message: "lookup failed" }),
    false,
  );
});
