import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  checkOriginal,
  validateManifest,
  defaultManifestPath,
} from "../scripts/compatibility/check-original.mjs";
import {
  orderDocument,
  customerStatement,
  documentPages,
  documentGreeting,
} from "../src/lib/sales-document";
import { resolveSupabaseConfig } from "../src/lib/supabase-config";
import { hasConfirmedArchive } from "../src/lib/media-policy";
import type { Customer, Order, Payment, AppData } from "../src/lib/domain";

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "asoom-legacy-boundary-"));
  const path = "public/brand/test.svg";
  mkdirSync(join(root, "public/brand"), { recursive: true });
  writeFileSync(join(root, path), "test-only-brand");
  const manifest = {
    schema: 1,
    files: [
      {
        path,
        bytes: 15,
        sha256: createHash("sha256").update("test-only-brand").digest("hex"),
        group: "brand-and-media",
      },
    ],
  };
  return { root, path, manifest };
}

test("original compatibility: only the explicit functional overlay differs from immutable150-file boundary", () => {
  const manifest = JSON.parse(readFileSync(defaultManifestPath, "utf8"));
  const overlay = JSON.parse(
    readFileSync(
      "reports/legacy-compatibility/current-functional-overlay.json",
      "utf8",
    ),
  ) as { files: { path: string; sha256: string }[] };
  const result = checkOriginal(process.cwd(), manifest);
  assert.equal(manifest.files.length, 150);
  assert.equal(manifest.original_baseline_unchanged_files, 149);
  assert.equal(result.status, "REVIEW_REQUIRED");
  assert.equal(result.matched, 150 - overlay.files.length);
  assert.deepEqual(
    result.findings.map((entry: { path: string }) => entry.path).sort(),
    overlay.files.map((entry) => entry.path).sort(),
  );
  for (const entry of overlay.files)
    assert.equal(
      createHash("sha256").update(readFileSync(entry.path)).digest("hex"),
      entry.sha256,
    );
});

test("original compatibility: same-size brand mutation is flagged by hash", () => {
  const f = fixture();
  try {
    assert.equal(checkOriginal(f.root, f.manifest).status, "UNCHANGED");
    writeFileSync(join(f.root, f.path), "test-only-branD");
    assert.deepEqual(checkOriginal(f.root, f.manifest).findings, [
      { path: f.path, group: "brand-and-media", state: "changed" },
    ]);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("original compatibility: missing assets and directory replacements cannot pass", () => {
  const f = fixture();
  try {
    rmSync(join(f.root, f.path));
    assert.equal(
      checkOriginal(f.root, f.manifest).findings[0].state,
      "missing",
    );
    mkdirSync(join(f.root, f.path));
    assert.equal(
      checkOriginal(f.root, f.manifest).findings[0].state,
      "unsafe-file-type-or-link",
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("original compatibility: symlink parents cannot read outside the candidate root", () => {
  const f = fixture(),
    outside = mkdtempSync(join(tmpdir(), "asoom-boundary-outside-"));
  try {
    writeFileSync(join(outside, "test.svg"), "test-only-brand");
    rmSync(join(f.root, "public/brand"), { recursive: true });
    symlinkSync(outside, join(f.root, "public/brand"), "dir");
    assert.equal(
      checkOriginal(f.root, f.manifest).findings[0].state,
      "unsafe-file-type-or-link",
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("original compatibility: traversal, secrets paths and duplicate manifest entries rejected", () => {
  const f = fixture();
  try {
    for (const path of [
      "../escape",
      "/etc/passwd",
      "C:\\outside",
      ".git/config",
      ".env.local",
      "x//y",
      "x/./y",
    ]) {
      assert.throws(() =>
        validateManifest({
          ...f.manifest,
          files: [{ ...f.manifest.files[0], path }],
        }),
      );
    }
    assert.throws(() =>
      validateManifest({
        ...f.manifest,
        files: [...f.manifest.files, ...f.manifest.files],
      }),
    );
    assert.throws(() => validateManifest({ schema: 1, files: [] }));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("original compatibility: additions remain unassessed; checker never seals them silently", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, "src/new-module"), { recursive: true });
    writeFileSync(
      join(f.root, "src/new-module/future.ts"),
      "throw new Error('not imported');",
    );
    const before = JSON.stringify(f.manifest);
    assert.equal(checkOriginal(f.root, f.manifest).status, "UNCHANGED");
    assert.match(checkOriginal(f.root, f.manifest).scope, /New files/);
    assert.equal(JSON.stringify(f.manifest), before);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("original compatibility: CLI candidate cannot replace trusted baseline; drift returns2", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, "reports/legacy-compatibility"), {
      recursive: true,
    });
    writeFileSync(
      join(f.root, "reports/legacy-compatibility/original-contract.json"),
      JSON.stringify(f.manifest),
    );
    const run = spawnSync(
      process.execPath,
      ["scripts/compatibility/check-original.mjs", "--root", f.root],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 2);
    const result = JSON.parse(run.stdout);
    assert.equal(result.protectedFiles, 150);
    assert.equal(result.status, "REVIEW_REQUIRED");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

const customer: Customer = {
  id: "fixture-customer",
  name: "عميل توضيحي",
  phone: "",
  city: "",
  tag: "deposit",
};
function order(currency: Order["currency"] = "SAR"): Order {
  return {
    id: `fixture-${currency}`,
    number: 2001,
    customerId: customer.id,
    departmentId: "fixture",
    product: "منتج توضيحي",
    details: "وصف توضيحي",
    batch: "",
    quantity: 1,
    total: 50,
    cost: null,
    currency,
    status: "pending",
    paymentMethod: "deposit",
    image: "/fixture/legacy-only.png",
    createdAt: "2026-11-28T10:00:00.000Z",
    createdBy: "fixture",
  };
}

test("original contract: legacy image, null cost, invoice reference and input bytes preserved", () => {
  const input = order();
  const payments: Payment[] = [
    {
      id: "fixture-payment",
      orderId: input.id,
      amount: 20,
      receipt: "/fixture/private-proof",
      createdAt: input.createdAt,
      createdBy: "fixture",
    },
  ];
  const before = JSON.stringify({ input, payments, customer });
  const doc = orderDocument(input, customer, payments);
  assert.equal(doc.reference, "AS-2001");
  assert.equal(doc.legacyImage, input.image);
  assert.equal(doc.paid, 20);
  assert.equal(doc.due, 30);
  assert.equal(input.cost, null);
  assert.doesNotMatch(JSON.stringify(doc), /private-proof|createdBy|"cost"/);
  assert.equal(JSON.stringify({ input, payments, customer }), before);
});

test("original contract: individual images and long descriptions survive pagination without double charging", () => {
  const input: Order = {
    ...order(),
    image: undefined,
    pricingMode: "per_item",
    details: "",
    quantity: 2,
    items: [
      {
        name: "منتج توضيحي",
        details: "تفصيل توضيحي 🌷 ".repeat(150),
        quantity: 2,
        unitPrice: 25,
        imageUrl: "/fixture/item-own.png",
      },
    ],
  };
  const before = JSON.stringify(input);
  const doc = orderDocument(input, customer, []),
    rows = documentPages(doc).flat();
  assert.equal(doc.rows[0].imageUrl, "/fixture/item-own.png");
  assert.equal(
    rows.map((row) => row.details).join(""),
    input.items![0].details,
  );
  assert.equal(
    rows.reduce((sum, row) => sum + (row.amount ?? 0), 0),
    50,
  );
  assert.equal(rows.filter((row) => row.imageUrl).length, 1);
  assert.equal(JSON.stringify(input), before);
});

test("original contract: statements keep currency boundaries and cancelled/other-customer exclusion", () => {
  const sar = order(),
    usd = { ...order("USD"), number: 2002 },
    cancelled: Order = {
      ...order(),
      id: "fixture-cancelled",
      status: "cancelled",
    },
    other = { ...order(), id: "fixture-other", customerId: "other-customer" };
  const data: AppData = {
    orders: [sar, usd, cancelled, other],
    customers: [customer],
    payments: [],
    expenses: [],
    departments: [],
    activities: [],
    profiles: [],
  };
  const before = JSON.stringify(data);
  const doc = customerStatement(data, customer, "SAR", sar.createdAt);
  assert.equal(doc.total, 50);
  assert.equal(doc.currency, "SAR");
  assert.deepEqual(
    doc.rows.map((row) => row.key),
    [sar.id],
  );
  assert.match(documentGreeting(doc), /ASOOM WORLDS/);
  assert.equal(JSON.stringify(data), before);
});

test("original contract: public connection remains fail-closed and media deletion requires archive confirmation", () => {
  assert.equal(resolveSupabaseConfig(undefined, undefined).mode, "invalid");
  assert.equal(
    resolveSupabaseConfig(
      "https://fixture.invalid",
      "sb_secret_fixture_not_live",
    ).mode,
    "invalid",
  );
  assert.equal(hasConfirmedArchive(null, null), false);
  assert.equal(
    hasConfirmedArchive(
      { status: "sent", file_id: "fixture-file" },
      new Error("fixture failure"),
    ),
    false,
  );
  assert.equal(
    hasConfirmedArchive({ status: "pending", file_id: "fixture-file" }, null),
    false,
  );
  assert.equal(
    hasConfirmedArchive({ status: "sent", file_id: "fixture-file" }, null),
    true,
  );
});
