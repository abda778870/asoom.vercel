#!/usr/bin/env node
// Isolated local visual preview only. No Next routes, Supabase credentials or remote calls.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildOperationsPreview } from "../tests/helpers/operations-preview.mjs";

const preview = await buildOperationsPreview();
const files = new Map([
  ["/", { type: "text/html; charset=utf-8", bytes: preview.html }],
  [
    "/preview.js",
    { type: "text/javascript; charset=utf-8", bytes: preview.javascript },
  ],
  [
    "/preview-font.woff2",
    {
      type: "font/woff2",
      bytes: readFileSync(
        resolve(
          "node_modules/@fontsource/tajawal/files/tajawal-arabic-400-normal.woff2",
        ),
      ),
    },
  ],
  [
    "/brand/monogram.svg",
    { type: "image/svg+xml", bytes: readFileSync("public/brand/monogram.svg") },
  ],
]);
createServer((req, res) => {
  const path = new URL(req.url, "http://preview.invalid").pathname;
  const file = files.get(path);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'",
  );
  if (!file) {
    res.writeHead(404);
    res.end("Local preview only");
    return;
  }
  res.writeHead(200, { "Content-Type": file.type });
  res.end(file.bytes);
}).listen(3100, "0.0.0.0", () =>
  console.log(
    "Local ASOOM operations preview at port 3100 — fixtures only; persistence and all external connections disabled.",
  ),
);
