#!/usr/bin/env node
/** Offline/read-only legacy boundary check. Never loads application code or env files. */
import { createHash } from "node:crypto";
import { readFileSync, lstatSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const defaultManifestPath = resolve(
  projectRoot,
  "reports/legacy-compatibility/original-contract.json",
);

export function validateManifest(manifest) {
  if (
    manifest?.schema !== 1 ||
    !Array.isArray(manifest.files) ||
    !manifest.files.length
  )
    throw new Error("Invalid compatibility manifest");
  const paths = new Set();
  for (const file of manifest.files) {
    if (
      typeof file?.path !== "string" ||
      !file.path ||
      isAbsolute(file.path) ||
      file.path.includes("\\") ||
      file.path
        .split("/")
        .some(
          (part) =>
            !part ||
            part === "." ||
            part === ".." ||
            part === ".git" ||
            (part.startsWith(".env") && part !== ".env.example"),
        ) ||
      paths.has(file.path) ||
      !/^[a-f0-9]{64}$/.test(file.sha256) ||
      !Number.isSafeInteger(file.bytes) ||
      file.bytes < 0 ||
      file.bytes > 32 * 1024 * 1024 ||
      typeof file.group !== "string" ||
      !file.group
    )
      throw new Error("Unsafe or invalid compatibility entry");
    paths.add(file.path);
  }
  return manifest;
}

export function checkOriginal(root, manifest) {
  validateManifest(manifest);
  const base = realpathSync(root);
  const findings = [];
  let matched = 0;
  for (const entry of manifest.files) {
    const path = resolve(base, entry.path);
    const finding = (state) =>
      findings.push({ path: entry.path, group: entry.group, state });
    try {
      const info = lstatSync(path);
      const actual = realpathSync(path);
      const within = relative(base, actual);
      if (
        !info.isFile() ||
        info.isSymbolicLink() ||
        actual !== path ||
        !within ||
        within.startsWith(".." + sep) ||
        isAbsolute(within)
      ) {
        finding("unsafe-file-type-or-link");
        continue;
      }
      if (info.size !== entry.bytes) {
        finding("changed");
        continue;
      }
      const digest = createHash("sha256")
        .update(readFileSync(path))
        .digest("hex");
      if (digest !== entry.sha256) finding("changed");
      else matched++;
    } catch (error) {
      finding(error?.code === "ENOENT" ? "missing" : "unreadable");
    }
  }
  return {
    status: findings.length ? "REVIEW_REQUIRED" : "UNCHANGED",
    protectedFiles: manifest.files.length,
    matched,
    findings,
    scope:
      "Only listed file bytes checked. New files, runtime behavior, visual rendering, provider settings and production data are NOT certified.",
    sideEffects: "none; offline filesystem reads only",
  };
}

export function main(args) {
  let root = projectRoot;
  if (args.length) {
    if (args.length !== 2 || args[0] !== "--root") {
      console.error(
        "Use: node scripts/compatibility/check-original.mjs [--root <candidate-checkout>]",
      );
      return 1;
    }
    root = resolve(args[1]);
  }
  try {
    // Always use the reviewer's manifest, not a replacement in the candidate checkout.
    const manifest = JSON.parse(readFileSync(defaultManifestPath, "utf8"));
    const result = checkOriginal(root, manifest);
    console.log(JSON.stringify(result, null, 2));
    return result.status === "UNCHANGED" ? 0 : 2;
  } catch {
    console.error(
      "Compatibility check could not read a safe manifest/root; no application or provider action was performed.",
    );
    return 1;
  }
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = main(process.argv.slice(2));
}
