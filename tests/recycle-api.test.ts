import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("recycle API fails closed on missing migration, validates kind/confirmation and enforces privileges before writes", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/recycle-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /Recycle API contracts pass/);
});
