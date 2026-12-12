/** Offline browser support using libraries already shipped in the locked Chromium package. */
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { brotliDecompressSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import chromium from "@sparticuz/chromium";
export async function offlineBrowserOptions() {
  const directory = mkdtempSync(join(tmpdir(), "asoom-v2-browser-")),
    archive = join(directory, "libraries.tar");
  const require = createRequire(join(process.cwd(), "package.json"));
  const source = join(
    dirname(require.resolve("@sparticuz/chromium")),
    "../bin/al2023.tar.br",
  );
  writeFileSync(archive, brotliDecompressSync(readFileSync(source)));
  const entries = execFileSync("tar", ["-tf", archive], { encoding: "utf8" })
    .trim()
    .split("\n");
  if (entries.some((p) => !p.startsWith("lib/") || p.split("/").includes("..")))
    throw new Error("Unexpected bundled library archive entry");
  execFileSync("tar", ["-xf", archive, "-C", directory]);
  // Keep web security enabled; upstream Lambda convenience flags disable it by default.
  const args = chromium.args
    .filter(
      (arg) =>
        ![
          "--disable-web-security",
          "--disable-site-isolation-trials",
          "--allow-running-insecure-content",
        ].includes(arg),
    )
    .map((arg) =>
      arg.startsWith("--disable-features=")
        ? arg.replace(/,?IsolateOrigins|,?site-per-process/g, "")
        : arg,
    );
  return {
    options: {
      executablePath: await chromium.executablePath(),
      args,
      headless: true,
      env: {
        ...process.env,
        LD_LIBRARY_PATH: [join(directory, "lib"), process.env.LD_LIBRARY_PATH]
          .filter(Boolean)
          .join(":"),
      },
    },
    cleanup: () => rmSync(directory, { recursive: true }),
  };
}
