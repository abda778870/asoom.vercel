#!/usr/bin/env node
// Run: node --import tsx scripts/v2/preview-legacy-lines.mjs --fixture tests/fixtures/v2/basic.json
// Local, synthetic, explicitly selected fixtures only. No database or environment loader.
import { realpathSync, statSync, readFileSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_FIXTURE_BYTES,
  previewLegacyOrder,
} from "../../src/lib/v2/legacy-line-preview.ts";

const fixtureRoot = realpathSync(
  fileURLToPath(new URL("../../tests/fixtures/v2/", import.meta.url)),
);
function readFixture(path) {
  const resolved = realpathSync(resolve(path));
  const within = relative(fixtureRoot, resolved);
  if (
    !within ||
    within.startsWith("..") ||
    isAbsolute(within) ||
    !resolved.endsWith(".json")
  )
    throw new Error(
      "Only explicit JSON files inside tests/fixtures/v2 are allowed",
    );
  if (
    !statSync(resolved).isFile() ||
    statSync(resolved).size > MAX_FIXTURE_BYTES
  )
    throw new Error("Fixture file size/type limit");
  const data = JSON.parse(readFileSync(resolved, "utf8"));
  if (data?.fixtureOnly !== true)
    throw new Error("Synthetic fixtureOnly marker required");
  return data;
}
try {
  const args = process.argv.slice(2);
  if (
    ![2, 4].includes(args.length) ||
    args[0] !== "--fixture" ||
    (args.length === 4 && args[2] !== "--map")
  )
    throw new Error(
      "Use --fixture <synthetic.json> [--map <saved-preview.json>]",
    );
  const source = readFixture(args[1]);
  const saved = args.length === 4 ? readFixture(args[3]).mapping : null;
  if (args.length === 4 && (!saved || typeof saved !== "object"))
    throw new Error("Saved mapping required");
  const preview = previewLegacyOrder(source.order, saved);
  console.log(JSON.stringify({ fixtureOnly: true, ...preview }, null, 2));
  if (preview.status !== "ready") process.exitCode = 2;
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Local fixture preview failed",
  );
  process.exitCode = 1;
}
