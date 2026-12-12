import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
test("staff-removal API denies staff, inactive admin and self; safely forwards only authorized requests to SQL", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/delete-staff-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /Staff removal API contracts pass/);
});

test("new staff accounts reuse deleted usernames with independent Auth emails; live conflicts and missing schema fail before provisioning", () => {
  const output = execFileSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "tests/helpers/staff-username-reuse-api.ts",
    ],
    { encoding: "utf8", timeout: 30000 },
  );
  assert.match(output, /Staff username reuse API contracts pass/);
});
