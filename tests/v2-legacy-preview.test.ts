import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  unlinkSync,
  readdirSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  canonicalJson,
  previewLegacyOrder,
  type ImportMap,
} from "../src/lib/v2/legacy-line-preview";
import { readMigrations } from "../scripts/migrate-database.mjs";

const fixture = () =>
  JSON.parse(readFileSync("tests/fixtures/v2/basic.json", "utf8")).order;
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const v of Object.values(value)) frozen(v);
  }
  return value;
}
test("P01 pure preview preserves immutable source, exact Arabic whitespace, zero and unknown costs", () => {
  const source = frozen(fixture()),
    before = JSON.stringify(source),
    result = previewLegacyOrder(source);
  assert.equal(result.status, "ready");
  assert.equal(JSON.stringify(source), before);
  assert.deepEqual(result.sourceSnapshot, source);
  assert.equal(result.lines[0].name, "  قميص تجريبي  ");
  assert.equal(result.lines[0].details, source.items[0].details);
  assert.equal(result.lines[0].size, "M");
  assert.equal(result.lines[0].color, "أزرق");
  assert.equal(result.lines[0].unitPrice, 0);
  assert.equal(result.lines[0].cost, null);
  assert.equal(Object.hasOwn(result.lines[1], "cost"), false);
  assert.equal(result.financialEffect, "none");
  assert.equal(result.sourceOfTruth, "legacy-json");
});
test("P01 persisted-map retry creates no IDs and keeps the entire preview stable", () => {
  const source = fixture();
  const first = previewLegacyOrder(source);
  const saved = JSON.parse(JSON.stringify(first.mapping));
  const second = previewLegacyOrder(source, saved, () => {
    throw new Error("Unexpected new ID");
  });
  assert.deepEqual(second, first);
});
test("P01 intentional identical lines remain separate with different UUIDs", () => {
  const source = fixture();
  source.items = [source.items[0], structuredClone(source.items[0])];
  source.quantity = 4;
  const result = previewLegacyOrder(source);
  assert.equal(result.lines.length, 2);
  assert.notEqual(result.lines[0].id, result.lines[1].id);
  assert.equal(result.lines[0].name, result.lines[1].name);
});
test("P01 legacy reorder, quantity/price/image edits, additions/deletions and owner changes invalidate map", () => {
  const source = fixture(),
    map = previewLegacyOrder(source).mapping!;
  const variants = [
    { ...source, items: [...source.items].reverse() },
    {
      ...source,
      items: [{ ...source.items[0], quantity: 3 }, source.items[1]],
    },
    {
      ...source,
      items: [{ ...source.items[0], unitPrice: 5 }, source.items[1]],
    },
    { ...source, image: "changed.jpg" },
    { ...source, items: [...source.items, { ...source.items[0] }] },
    { ...source, items: source.items.slice(0, 1) },
    { ...source, customerId: randomUUID() },
    { ...source, total: 74 },
    { ...source, unknownFutureField: true },
  ];
  for (const variant of variants) {
    const result = previewLegacyOrder(variant, map, () => {
      throw new Error("Must not allocate on stale source");
    });
    assert.equal(result.status, "stale");
    assert.deepEqual(result.lines, []);
    assert.equal(result.mapping, null);
    assert.ok(result.warnings.some((w) => w.code === "STALE_IMPORT_MAP"));
  }
  assert.equal(
    previewLegacyOrder(source, {
      ...map,
      mapperVersion: "changed",
    } as unknown as ImportMap).status,
    "stale",
  );
});
test("P01 JSON key order is not line identity; array order remains fingerprinted", () => {
  const source = fixture();
  const reorderedKeys = Object.fromEntries(Object.entries(source).reverse());
  const first = previewLegacyOrder(source);
  assert.deepEqual(
    previewLegacyOrder(reorderedKeys, first.mapping).mapping,
    first.mapping,
  );
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
});
test("P01 rejects missing/duplicate/corrupt saved line IDs rather than remapping", () => {
  const source = fixture(),
    map = previewLegacyOrder(source).mapping!;
  for (const lineIds of [
    [],
    ["item-0", "item-1"],
    [map.lineIds[0], map.lineIds[0]],
  ]) {
    const result = previewLegacyOrder(source, { ...map, lineIds });
    assert.equal(result.status, "review");
    assert.deepEqual(result.lines, []);
    assert.ok(result.warnings.some((w) => w.code === "INVALID_IMPORT_MAP"));
  }
});
test("P01 rejects colliding generated UUIDs without merging intentional duplicates", () => {
  const id = randomUUID();
  const result = previewLegacyOrder(fixture(), null, () => id);
  assert.equal(result.status, "review");
  assert.equal(result.mapping, null);
  assert.deepEqual(result.lines, []);
});
test("P01 SKU and pictures are optional and general image is not copied onto each line", () => {
  const result = previewLegacyOrder(fixture());
  assert.equal(Object.hasOwn(result.lines[1], "sku"), false);
  assert.deepEqual(result.lines[1].images, []);
  assert.equal(result.orderImages.length, 1);
  assert.equal(result.lines[0].images.length, 1);
  assert.equal(result.orderImages[0].role, "customer-submitted");
  assert.equal(result.orderImages[0].fidelity, "unknown");
  assert.equal(result.lines[0].images[0].fidelity, "unknown");
  assert.notEqual(
    result.orderImages[0].reference,
    result.lines[0].images[0].reference,
  );
});
for (const kind of ["absent", "null", "empty"] as const)
  test(`P01 ${kind} items uses an order envelope without inventing prices or distributing totals`, () => {
    const source = fixture();
    if (kind === "absent") delete source.items;
    else source.items = kind === "null" ? null : [];
    const result = previewLegacyOrder(source);
    assert.equal(result.status, "ready");
    assert.equal(result.lines.length, 1);
    assert.equal(result.lines[0].name, source.product);
    assert.equal(result.lines[0].quantity, 3);
    assert.equal(Object.hasOwn(result.lines[0], "unitPrice"), false);
    assert.equal(Object.hasOwn(result.lines[0], "cost"), false);
    assert.deepEqual(result.lines[0].images, []);
    assert.equal(result.orderImages[0].reference, source.image);
    assert.equal(result.comparison.allocatedManualTotal, false);
    assert.deepEqual(result.sourceSnapshot, source);
  });
test("P01 missing and null fields remain distinct, with warnings and no fabricated defaults", () => {
  const source = fixture();
  source.items = [
    { quantity: null, name: null, unitPrice: null, cost: null },
    {},
  ];
  delete source.currency;
  const result = previewLegacyOrder(source);
  assert.equal(result.status, "ready");
  assert.equal(result.lines[0].quantity, null);
  assert.equal(Object.hasOwn(result.lines[1], "quantity"), false);
  assert.equal(Object.hasOwn(result.lines[1], "currency"), false);
  assert.equal(result.comparison.quantity, null);
  assert.ok(result.warnings.some((w) => w.code === "UNKNOWN_QUANTITY"));
});
test("P01 handles long Arabic text and 100 new-contract lines while rejecting 101", () => {
  const source = fixture();
  source.quantity = 100;
  source.items = Array.from({ length: 100 }, () => ({
    name: "اختبار عربي ".repeat(100),
    details: "ملاحظات ".repeat(100),
    quantity: 1,
    unitPrice: 0,
  }));
  const result = previewLegacyOrder(source);
  assert.equal(result.status, "ready");
  assert.equal(result.lines.length, 100);
  source.items.push(source.items[0]);
  assert.equal(previewLegacyOrder(source).status, "review");
});
test("P01 preserves declared currencies, prices, quantities and ownership without conversion", () => {
  for (const currency of ["YER", "SAR", "USD"]) {
    const source = fixture();
    source.currency = currency;
    const result = previewLegacyOrder(source);
    assert.ok(
      result.lines.every(
        (x) =>
          x.currency === currency &&
          x.ownerId === source.customerId &&
          x.orderId === source.id,
      ),
    );
    assert.deepEqual(
      result.lines.map((x) => x.unitPrice),
      [0, null],
    );
    assert.equal(result.comparison.quantity, 3);
  }
  const source = fixture();
  source.items[0].currency = "USD";
  assert.equal(previewLegacyOrder(source).lines[0].currency, "USD");
});
test("P01 manual total and order-wide cost stay in original snapshot, never allocated to items", () => {
  const source = fixture();
  source.cost = 22.75;
  const result = previewLegacyOrder(source);
  assert.deepEqual(result.sourceSnapshot, source);
  assert.equal(result.lines[0].cost, null);
  assert.equal(Object.hasOwn(result.lines[1], "cost"), false);
  assert.ok(
    result.warnings.some((w) => w.code === "MANUAL_TOTAL_NOT_ALLOCATED"),
  );
  assert.equal(result.financialEffect, "none");
});
for (const [name, patch] of Object.entries({
  invalidQuantity: { quantity: -1 },
  invalidPrice: { unitPrice: "12" },
  invalidCost: { cost: -1 },
  invalidName: { name: 123 },
  invalidImage: { image: {} },
  invalidFraction: { quantity: 1.5 },
}))
  test(`P01 invalid data retained for review: ${name}`, () => {
    const source = fixture();
    Object.assign(source.items[0], patch);
    const result = previewLegacyOrder(source);
    assert.equal(result.status, "review");
    assert.deepEqual(result.sourceSnapshot, source);
    assert.equal(result.mapping, null);
    assert.deepEqual(result.lines, []);
  });
test("P01 invalid order/ownership/items, non-JSON and oversize data fail closed", () => {
  for (const source of [
    null,
    [],
    {},
    { ...fixture(), customerId: "other" },
    { ...fixture(), items: "broken" },
    { ...fixture(), items: [null] },
    { ...fixture(), huge: "x".repeat(1024 * 1024) },
    { ...fixture(), bad: NaN },
    { ...fixture(), bad: undefined },
  ]) {
    const result = previewLegacyOrder(source);
    assert.equal(result.status, "review");
    assert.deepEqual(result.lines, []);
  }
});
function cli(args: string[], guard = true) {
  return spawnSync(
    process.execPath,
    [
      ...(guard ? ["--import", "./tests/fixtures/v2/deny-network.mjs"] : []),
      "--import",
      "tsx",
      "scripts/v2/preview-legacy-lines.mjs",
      ...args,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        SUPABASE_DB_URL: "P01_SECRET_SENTINEL",
        DATABASE_URL: "P01_SECRET_SENTINEL",
      },
      maxBuffer: 8 * 1024 * 1024,
    },
  );
}
test("P01 CLI works with all network entrypoints denied and does not expose environment secrets", () => {
  const result = cli(["--fixture", "tests/fixtures/v2/basic.json"]);
  assert.equal(result.status, 0, result.stderr);
  const preview = JSON.parse(result.stdout);
  assert.equal(preview.status, "ready");
  assert.equal(preview.financialEffect, "none");
  assert.ok(!result.stdout.includes("P01_SECRET_SENTINEL"));
  const guard = spawnSync(
    process.execPath,
    [
      "--import",
      "./tests/fixtures/v2/deny-network.mjs",
      "-e",
      "fetch('https://example.invalid')",
    ],
    { encoding: "utf8" },
  );
  assert.notEqual(guard.status, 0);
  assert.match(guard.stderr, /P01_NETWORK_ATTEMPT/);
});
test("P01 CLI saved mapping roundtrip and stale-map exit code", () => {
  const saved = `tests/fixtures/v2/saved-${process.pid}.json`;
  const changed = `tests/fixtures/v2/changed-${process.pid}.json`;
  try {
    const first = cli(["--fixture", "tests/fixtures/v2/basic.json"]);
    assert.equal(first.status, 0, first.stderr);
    writeFileSync(saved, first.stdout);
    const retry = cli([
      "--fixture",
      "tests/fixtures/v2/basic.json",
      "--map",
      saved,
    ]);
    assert.equal(retry.status, 0, retry.stderr);
    assert.deepEqual(
      JSON.parse(retry.stdout).mapping,
      JSON.parse(first.stdout).mapping,
    );
    const source = fixture();
    source.items.reverse();
    writeFileSync(
      changed,
      JSON.stringify({ fixtureOnly: true, order: source }),
    );
    const stale = cli(["--fixture", changed, "--map", saved]);
    assert.equal(stale.status, 2, stale.stderr);
    assert.equal(JSON.parse(stale.stdout).status, "stale");
  } finally {
    for (const path of [saved, changed]) {
      try {
        unlinkSync(path);
      } catch {}
    }
  }
});
test("P01 CLI refuses implicit, outside-root, URL, env and unsupported arguments", () => {
  for (const args of [
    [],
    ["--fixture", ".env.local"],
    ["--fixture", "package.json"],
    ["--fixture", "https://example.invalid/order.json"],
    ["--database", "production"],
    ["--fixture", "tests/fixtures/v2/basic.json", "--force", "yes"],
  ])
    assert.notEqual(cli(args).status, 0);
});
test("P01 CLI resolves symlinks before enforcing the fixture-only boundary", () => {
  const path = `tests/fixtures/v2/outside-${process.pid}.json`;
  try {
    symlinkSync("../../../package.json", path);
    assert.notEqual(cli(["--fixture", path]).status, 0);
  } finally {
    try {
      unlinkSync(path);
    } catch {}
  }
});
test("P01 SQL proposal is not auto-discovered; only numbered production migrations are inputs", () => {
  const migrations = readMigrations();
  // Only the original 11 production migrations plus the reviewed additive V2
  // migrations are inputs. The guard's real intent: no P01/P02 experiment and
  // no unrelated SQL is ever auto-discovered as a migration.
  const allowed = [
    "001_asoom.sql",
    "002_telegram_settings.sql",
    "003_telegram_media_recovery.sql",
    "004_team_admin_access.sql",
    "005_work_access_and_email_onboarding.sql",
    "006_remove_staff_safely.sql",
    "007_email_settings.sql",
    "008_order_items_and_initial_receipt.sql",
    "009_recycle_bin.sql",
    "010_per_product_images.sql",
    "011_reuse_deleted_staff_usernames.sql",
    "012_v2_invoice_transfer.sql",
    "013_v2_purchase_groups.sql",
    "014_v2_purchase_assistant.sql",
    "015_v2_settlement.sql",
    "016_v2_delivery.sql",
    "017_v2_source_map.sql",
    "018_v2_outbox.sql",
  ];
  assert.deepEqual(migrations.map((m) => m.name).sort(), [...allowed].sort());
  assert.ok(
    migrations.every(
      (m) => !m.sql.includes("p01_fixture") && !m.name.includes("p01"),
    ),
  );
});
test("P01 pure mapper remains isolated outside the explicit opt-in operations adapter; CLI stays offline", () => {
  function files(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? files(join(directory, entry.name))
        : [join(directory, entry.name)],
    );
  }
  for (const path of files("src").filter(
    (path) =>
      !path.startsWith("src/lib/v2/") &&
      !path.startsWith("src/lib/operations/") &&
      !path.startsWith("src/components/v2/") &&
      !path.startsWith("src/app/portal/") &&
      !path.startsWith("src/app/api/portal/") &&
      /\.(ts|tsx)$/.test(path),
  ))
    assert.doesNotMatch(
      readFileSync(path, "utf8"),
      /(?:from\s*|import\s*\()["'][^"']*(?:\/v2\/|v2\/order-line|v2\/legacy-line-preview)/,
      path,
    );
  for (const path of [
    "scripts/v2/preview-legacy-lines.mjs",
    "src/lib/v2/order-line.ts",
    "src/lib/v2/legacy-line-preview.ts",
  ])
    assert.doesNotMatch(
      readFileSync(path, "utf8"),
      /process\.env|dotenv|@supabase|\bfetch\s*\(|node:(?:http|https|net|tls)|\bpg\b|pglite/i,
      path,
    );
});

test("P01 invalid order totals/costs and quantities require review without changing raw values", () => {
  for (const patch of [{ total: "invalid" }, { cost: -1 }, { quantity: -1 }]) {
    const source = { ...fixture(), ...patch };
    const result = previewLegacyOrder(source);
    assert.equal(result.status, "review");
    assert.equal(result.mapping, null);
    assert.deepEqual(result.sourceSnapshot, source);
  }
});
test("P01 header/line quantity discrepancy is explicit review, never silently repaired", () => {
  const source = fixture();
  source.quantity = 99;
  const result = previewLegacyOrder(source);
  assert.equal(result.status, "review");
  assert.equal(result.mapping, null);
  assert.equal(result.comparison.quantity, 3);
  assert.ok(result.warnings.some((w) => w.code === "ORDER_QUANTITY_MISMATCH"));
  assert.deepEqual(result.sourceSnapshot, source);
});
