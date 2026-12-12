import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveSupabaseConfig } from "../src/lib/supabase-config";

test("the application never activates a local workspace when configuration is missing", () => {
  assert.equal(resolveSupabaseConfig(undefined, undefined).mode, "invalid");
  const source = readFileSync("src/components/sales-app.tsx", "utf8");
  assert.doesNotMatch(
    source,
    /loadLocalData|saveLocalData|applyLocalCommand|localProfile|isLocalMode/,
  );
  assert.match(source, /\[authed, setAuthed\] = useState\(false\)/);
  assert.match(source, /await api\(action, payload\)/);
  assert.doesNotMatch(
    readFileSync("src/lib/supabase.ts", "utf8"),
    /mode === "local"/,
  );
});
test("legacy recovery is a read-only raw export, not an automatic import or overwrite", () => {
  const source = readFileSync(
    "src/components/legacy-local-recovery.tsx",
    "utf8",
  );
  assert.match(source, /asoom-sales-v2/);
  assert.match(source, /asoom-demo-v1/);
  assert.match(source, /ASOOM-LEGACY-BROWSER-RESCUE/);
  assert.doesNotMatch(
    source,
    /setItem|removeItem|\.clear\(|JSON\.parse|fetch\(/,
  );
  assert.match(source, /localStorage.getItem/);
});

test("login does not publish an owner email as a prefilled identity", () => {
  const source = readFileSync("src/components/sales-app.tsx", "utf8");
  const loginInput = source.match(/<input\s+name="login"[\s\S]*?\/>/);
  assert.ok(loginInput, "login input must exist");
  assert.doesNotMatch(loginInput[0], /defaultValue=|\bvalue=/);
  assert.doesNotMatch(source, /[A-Za-z0-9._%+-]+@gmail\.com/);
});
