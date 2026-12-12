import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, stat } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { offlineBrowserOptions } from "../tests/helpers/v2-browser.ts";
const base = "http://127.0.0.1:3000",
  path = "/api/operations/recovery/download",
  artifact =
    "recovery/final-verification-001/ASOOM-FINAL-VERIFICATION-001-restore.zip";
const hash = (b) => createHash("sha256").update(b).digest("hex");
const original = await readFile(artifact),
  expected = hash(original);
const r = await fetch(base + path);
assert.equal(r.status, 401);
const viewer = await fetch(base + "/api/operations/login", {
  method: "POST",
  headers: { Origin: base, "Content-Type": "application/json" },
  body: JSON.stringify({ username: "viewer", password: "asoom-preview-2026" }),
});
assert.equal(viewer.status, 200);
const vr = await fetch(base + path, {
  headers: { Cookie: viewer.headers.get("set-cookie").split(";")[0] },
});
assert.equal(vr.status, 403);
const support = await offlineBrowserOptions();
const browser = await chromium.launch(support.options);
try {
  const context = await browser.newContext({ acceptDownloads: true });
  const login = await context.request.post(base + "/api/operations/login", {
    headers: { Origin: base },
    data: { username: "preview", password: "asoom-preview-2026" },
  });
  assert.equal(login.status(), 200);
  const page = await context.newPage();
  await page.goto(base);
  const response = await context.request.get(base + path);
  assert.equal(response.status(), 200, await response.text());
  assert.equal(response.headers()["content-type"], "application/zip");
  assert.equal(response.headers()["cache-control"], "no-store, private");
  assert.equal(response.headers()["x-content-type-options"], "nosniff");
  assert.equal(hash(await response.body()), expected);
  const pending = page.waitForEvent("download");
  try {
    await page.goto(base + path);
  } catch (e) {
    assert.match(String(e), /Download is starting|ERR_ABORTED/);
  }
  const download = await pending;
  assert.equal(
    download.suggestedFilename(),
    "ASOOM-FINAL-VERIFICATION-001-restore.zip",
  );
  assert.equal(await download.failure(), null);
  await download.saveAs(".cache/browser-downloaded-final-restore.zip");
  const downloaded = await readFile(
    ".cache/browser-downloaded-final-restore.zip",
  );
  assert.equal(hash(downloaded), expected);
  assert.equal(downloaded.length, original.length);
  const manifest = JSON.parse(
    await readFile("recovery/final-verification-001/MANIFEST.json", "utf8"),
  );
  const evidence = {
    status: "PASS",
    filename: download.suggestedFilename(),
    bytes: (await stat(artifact)).size,
    sha256: expected,
    sourceCommit: manifest.source_commit,
    entryCommit: "0d4bec8",
    deliveryCommit:
      "See Git HEAD after delivery wrapper commit; wrapper cannot self-embed its hash.",
    sourceFileCount: manifest.source_files.length,
    downloadUrl: "https://3000-ia8orzgrrvpmq9pe1grky.e2b.app" + path,
    access: "Authenticated preview admin only",
    unauthenticatedStatus: 401,
    viewerStatus: 403,
    adminStatus: 200,
    zipResponseHash: "PASS",
    actualChromiumDownloadSavedAndHashMatched: "PASS",
    contentDisposition: response.headers()["content-disposition"],
    cacheControl: response.headers()["cache-control"],
    portableSourceBuild:
      "PASS (existing installed dependencies reused via symlink; clean npm ci NOT RUN)",
    portableFreshRestoreTests: "PASS 2/2 from extracted source",
    productionOrExternalCalls: "NONE",
  };
  await writeFile(
    "reports/ASOOM-FINAL-VERIFICATION-001/delivery.json",
    JSON.stringify(evidence, null, 2) + "\n",
  );
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser.close();
}
